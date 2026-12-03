#nullable enable
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

public static class SatelliteTileServer
{
    private sealed class TileRef
    {
        public string Archive = "";
        public long Offset;
        public int Size;
        public uint Method;
        public uint RawSize;
    }

    private sealed class WorldSat
    {
        public int GridX;
        public int GridY;
        public Dictionary<string, TileRef> Tiles = new();
        public bool Calibrated;
        public int BaseW = 512;
        public int BaseH = 512;
        public int MarginX = 16;
        public int MarginY = 16;
    }

    private sealed class CachedBitmap
    {
        public Bitmap Bitmap = null!;
        public long LastUsed;
    }

    private static readonly Dictionary<string, WorldSat> Worlds = new(StringComparer.OrdinalIgnoreCase);
    private static readonly Dictionary<string, CachedBitmap> BmpCache = new(StringComparer.OrdinalIgnoreCase);
    private static long _clock;
    private static ImageCodecInfo? _jpegCodec;

    public static int Run()
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;
        _jpegCodec = ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.FormatID == ImageFormat.Jpeg.Guid);

        string? line;
        while ((line = Console.ReadLine()) != null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            try
            {
                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                var cmd = root.GetProperty("cmd").GetString();
                if (cmd == "world")
                {
                    var wName = root.GetProperty("world").GetString() ?? "";
                    var ws = new WorldSat
                    {
                        GridX = root.GetProperty("gridX").GetInt32(),
                        GridY = root.GetProperty("gridY").GetInt32(),
                    };
                    foreach (var prop in root.GetProperty("tiles").EnumerateObject())
                    {
                        var v = prop.Value;
                        ws.Tiles[prop.Name] = new TileRef
                        {
                            Archive = v.GetProperty("archive").GetString() ?? "",
                            Offset = v.GetProperty("offset").GetInt64(),
                            Size = v.GetProperty("size").GetInt32(),
                            Method = v.GetProperty("method").GetUInt32(),
                            RawSize = v.GetProperty("rawSize").GetUInt32(),
                        };
                    }
                    Worlds[wName] = ws;
                    WriteJson(new { ok = true, count = ws.Tiles.Count });
                }
                else if (cmd == "render")
                {
                    var wName = root.GetProperty("world").GetString() ?? "";
                    if (!Worlds.TryGetValue(wName, out var ws) || ws.Tiles.Count == 0)
                    {
                        WriteJson(new { ok = false, error = "world-not-loaded" });
                        continue;
                    }
                    double u0 = root.GetProperty("u0").GetDouble();
                    double v0 = root.GetProperty("v0").GetDouble();
                    double u1 = root.GetProperty("u1").GetDouble();
                    double v1 = root.GetProperty("v1").GetDouble();
                    int outW = Math.Clamp(root.GetProperty("width").GetInt32(), 64, 2048);
                    int outH = Math.Clamp(root.GetProperty("height").GetInt32(), 64, 2048);
                    int quality = root.TryGetProperty("quality", out var qp) ? Math.Clamp(qp.GetInt32(), 50, 95) : 88;

                    var jpg = RenderRegion(wName, ws, u0, v0, u1, v1, outW, outH, quality);
                    WriteJson(new { ok = true, b64 = Convert.ToBase64String(jpg) });
                }
                else
                {
                    WriteJson(new { ok = false, error = "unknown-cmd" });
                }
            }
            catch (Exception ex)
            {
                WriteJson(new { ok = false, error = ex.Message });
            }
        }
        return 0;
    }

    private static void WriteJson(object payload)
    {
        Console.Out.WriteLine(JsonSerializer.Serialize(payload));
        Console.Out.Flush();
    }

    private static byte[] ReadEntryBytes(TileRef e)
    {
        using var f = File.OpenRead(e.Archive);
        f.Seek(e.Offset, SeekOrigin.Begin);
        byte[] bytes = new byte[e.Size];
        f.ReadExactly(bytes);
        if (e.Method != 0)
        {
            using var zip = new MemoryStream(bytes);
            BIS.Core.Compression.LZSS.ReadLZSS(zip, out bytes, e.RawSize, false);
        }
        return bytes;
    }

    private static (byte[] Pixels, int Width, int Height) DecodePaaRaw(TileRef e, int targetMinDim)
    {
        byte[] raw = ReadEntryBytes(e);
        using var ms = new MemoryStream(raw);
        var paa = new BIS.PAA.PAA(ms, false);
        var mip = paa.Mipmaps
            .Where(m => m.Width >= targetMinDim && m.Height >= targetMinDim)
            .OrderBy(m => m.Width)
            .FirstOrDefault() ?? paa.Mipmaps.First();
        var pixels = BIS.PAA.PAA.GetARGB32PixelData(paa, ms, mip);
        return (pixels, mip.Width, mip.Height);
    }

    private static void CalibrateWorld(WorldSat ws)
    {
        ws.Calibrated = true;
        // Pick a tile pair with decent color variance to detect exact Terrain Builder overlap
        int cx = ws.GridX / 2, cy = ws.GridY / 2;
        (byte[] Pixels, int Width, int Height)? left = null, right = null;

        int[,] offsets = { { 0, 0 }, { -4, 0 }, { 4, 0 }, { 0, -4 }, { 0, 4 }, { -8, -8 }, { 8, 8 }, { -12, 4 } };
        for (int k = 0; k < offsets.GetLength(0); k++)
        {
            int tx = Math.Clamp(cx + offsets[k, 0], 0, Math.Max(0, ws.GridX - 2));
            int ty = Math.Clamp(cy + offsets[k, 1], 0, Math.Max(0, ws.GridY - 1));
            if (!ws.Tiles.TryGetValue($"{tx}:{ty}", out var refA) || !ws.Tiles.TryGetValue($"{tx + 1}:{ty}", out var refB))
                continue;
            try
            {
                var decA = DecodePaaRaw(refA, 4096);
                ws.BaseW = decA.Width;
                ws.BaseH = decA.Height;
                // Check variance on right quarter of decA so we don't calibrate on pure ocean
                double sum = 0, sumSq = 0;
                int cnt = 0;
                for (int y = decA.Height / 4; y < decA.Height * 3 / 4; y += 8)
                {
                    int idx = (y * decA.Width + (decA.Width - 24)) * 4;
                    double lum = decA.Pixels[idx] + decA.Pixels[idx + 1] + decA.Pixels[idx + 2];
                    sum += lum; sumSq += lum * lum; cnt++;
                }
                double variance = cnt > 0 ? (sumSq / cnt) - Math.Pow(sum / cnt, 2) : 0;
                left = decA;
                right = DecodePaaRaw(refB, 4096);
                if (variance > 60) break;
            }
            catch { }
        }

        if (left == null || right == null)
        {
            if (ws.Tiles.Values.FirstOrDefault() is { } anyRef)
            {
                try
                {
                    var d = DecodePaaRaw(anyRef, 4096);
                    ws.BaseW = d.Width;
                    ws.BaseH = d.Height;
                }
                catch { }
            }
            ws.MarginX = ws.BaseW >= 1024 ? 32 : 16;
            ws.MarginY = ws.BaseH >= 1024 ? 32 : 16;
            return;
        }

        var a = left.Value;
        var b = right.Value;
        int[] candidates = { 0, 16, 32, 64, 96, 128, 160, 256 };
        double bestErr = double.MaxValue;
        int bestOv = ws.BaseW >= 1024 ? 64 : 32;

        foreach (var ov in candidates)
        {
            if (ov > a.Width / 2) continue;
            if (ov == 0)
            {
                // Compare adjacent seam column a[W-1] vs b[0]
                double seamErr = 0; int sc = 0;
                for (int y = 32; y < a.Height - 32; y += 8)
                {
                    int ia = (y * a.Width + (a.Width - 1)) * 4;
                    int ib = (y * b.Width + 0) * 4;
                    seamErr += (Math.Abs(a.Pixels[ia] - b.Pixels[ib]) + Math.Abs(a.Pixels[ia + 1] - b.Pixels[ib + 1]) + Math.Abs(a.Pixels[ia + 2] - b.Pixels[ib + 2])) / 3.0;
                    sc++;
                }
                double avgSeam = sc > 0 ? seamErr / sc : 999;
                if (avgSeam + 2.5 < bestErr) { bestErr = avgSeam + 2.5; bestOv = 0; }
                continue;
            }
            double err = 0; int n = 0;
            int stepX = Math.Max(1, ov / 8);
            for (int y = 32; y < a.Height - 32; y += 12)
            {
                for (int dx = 2; dx < ov - 2; dx += stepX)
                {
                    int ia = (y * a.Width + (a.Width - ov + dx)) * 4;
                    int ib = (y * b.Width + dx) * 4;
                    err += (Math.Abs(a.Pixels[ia] - b.Pixels[ib]) + Math.Abs(a.Pixels[ia + 1] - b.Pixels[ib + 1]) + Math.Abs(a.Pixels[ia + 2] - b.Pixels[ib + 2])) / 3.0;
                    n++;
                }
            }
            double avg = n > 0 ? err / n : 999;
            if (avg < bestErr)
            {
                bestErr = avg;
                bestOv = ov;
            }
        }

        ws.MarginX = bestOv / 2;
        ws.MarginY = (bestOv * ws.BaseH / Math.Max(1, ws.BaseW)) / 2;
    }

    private static Bitmap? GetTileBitmap(string worldName, WorldSat ws, int tx, int ty, int targetMinDim)
    {
        if (!ws.Tiles.TryGetValue($"{tx}:{ty}", out var tref))
            return null;

        int bucketDim = targetMinDim <= 64 ? 64 : targetMinDim <= 128 ? 128 : targetMinDim <= 256 ? 256 : 4096;
        string cacheKey = $"{worldName}|{tx}:{ty}|{bucketDim}";
        if (BmpCache.TryGetValue(cacheKey, out var cached))
        {
            cached.LastUsed = ++_clock;
            return cached.Bitmap;
        }

        var (pixels, w, h) = DecodePaaRaw(tref, bucketDim);
        var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        var bits = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            for (int y = 0; y < h; y++)
                Marshal.Copy(pixels, y * w * 4, bits.Scan0 + y * bits.Stride, w * 4);
        }
        finally
        {
            bmp.UnlockBits(bits);
        }

        if (BmpCache.Count >= 160)
        {
            var evictKeys = BmpCache.OrderBy(kv => kv.Value.LastUsed).Take(40).Select(kv => kv.Key).ToList();
            foreach (var k in evictKeys)
            {
                BmpCache[k].Bitmap.Dispose();
                BmpCache.Remove(k);
            }
        }
        BmpCache[cacheKey] = new CachedBitmap { Bitmap = bmp, LastUsed = ++_clock };
        return bmp;
    }

    private static byte[] RenderRegion(string worldName, WorldSat ws, double u0, double v0, double u1, double v1, int outW, int outH, int quality)
    {
        if (!ws.Calibrated) CalibrateWorld(ws);

        using var canvas = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(canvas))
        {
            g.Clear(Color.FromArgb(20, 34, 48));
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.SmoothingMode = SmoothingMode.None;

            double du = Math.Max(1e-9, u1 - u0);
            double dv = Math.Max(1e-9, v1 - v0);

            int tx0 = Math.Max(0, (int)Math.Floor(u0 * ws.GridX));
            int tx1 = Math.Min(ws.GridX - 1, (int)Math.Floor((u1 - 1e-9) * ws.GridX));
            int ty0 = Math.Max(0, (int)Math.Floor(v0 * ws.GridY));
            int ty1 = Math.Min(ws.GridY - 1, (int)Math.Floor((v1 - 1e-9) * ws.GridY));

            double pxPerTile = Math.Max(outW / (du * ws.GridX), outH / (dv * ws.GridY));
            double innerRatio = (double)(ws.BaseW - 2 * ws.MarginX) / Math.Max(1, ws.BaseW);
            int targetMipDim = (int)Math.Ceiling((pxPerTile / Math.Max(0.25, innerRatio)) * 1.15);

            using var wrap = new ImageAttributes();
            wrap.SetWrapMode(WrapMode.TileFlipXY);

            for (int ty = ty0; ty <= ty1; ty++)
            {
                double tileV0 = (double)ty / ws.GridY;
                double tileV1 = (double)(ty + 1) / ws.GridY;
                float dstY0 = (float)((tileV0 - v0) / dv * outH);
                float dstY1 = (float)((tileV1 - v0) / dv * outH);

                for (int tx = tx0; tx <= tx1; tx++)
                {
                    Bitmap? tileBmp;
                    try { tileBmp = GetTileBitmap(worldName, ws, tx, ty, targetMipDim); }
                    catch { continue; }
                    if (tileBmp == null) continue;

                    double tileU0 = (double)tx / ws.GridX;
                    double tileU1 = (double)(tx + 1) / ws.GridX;
                    float dstX0 = (float)((tileU0 - u0) / du * outW);
                    float dstX1 = (float)((tileU1 - u0) / du * outW);

                    float scaleX = (float)tileBmp.Width / ws.BaseW;
                    float scaleY = (float)tileBmp.Height / ws.BaseH;
                    float mx = ws.MarginX * scaleX;
                    float my = ws.MarginY * scaleY;
                    float iw = tileBmp.Width - 2f * mx;
                    float ih = tileBmp.Height - 2f * my;

                    var destPoints = new[]
                    {
                        new PointF(dstX0, dstY0),
                        new PointF(dstX1, dstY0),
                        new PointF(dstX0, dstY1),
                    };
                    g.DrawImage(tileBmp, destPoints, new RectangleF(mx, my, iw, ih), GraphicsUnit.Pixel, wrap);
                }
            }
        }

        using var ms = new MemoryStream();
        if (_jpegCodec != null)
        {
            using var ep = new EncoderParameters(1);
            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
            canvas.Save(ms, _jpegCodec, ep);
        }
        else
        {
            canvas.Save(ms, ImageFormat.Jpeg);
        }
        return ms.ToArray();
    }
}
