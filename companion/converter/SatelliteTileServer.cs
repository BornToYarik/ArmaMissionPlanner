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

    private sealed class Placement
    {
        public string Texture = "";
        public double[] Dest = Array.Empty<double>();
        public double[] Src = Array.Empty<double>();
    }
    private sealed class WorldSat
    {
        public Dictionary<string, TileRef> Tiles = new();
        public List<Placement> Placements = new();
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
                    var ws = new WorldSat();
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
                    foreach (var p in root.GetProperty("placements").EnumerateArray())
                    {
                        var dest = p.GetProperty("dest").EnumerateArray().Select(v => v.GetDouble()).ToArray();
                        var src = p.GetProperty("src").EnumerateArray().Select(v => v.GetDouble()).ToArray();
                        if (dest.Length != 4 || src.Length != 4 || !dest.Concat(src).All(double.IsFinite))
                            throw new ArgumentException("Invalid satellite layout");
                        ws.Placements.Add(new Placement { Texture = p.GetProperty("texture").GetString() ?? "", Dest = dest, Src = src });
                    }
                    foreach (var cached in BmpCache.Values) cached.Bitmap.Dispose();
                    BmpCache.Clear();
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

    private static Bitmap? GetTileBitmap(string worldName, WorldSat ws, string texture, int targetMinDim)
    {
        if (!ws.Tiles.TryGetValue(texture, out var tref))
            return null;

        int bucketDim = targetMinDim <= 64 ? 64 : targetMinDim <= 128 ? 128 : targetMinDim <= 256 ? 256 : 4096;
        string cacheKey = $"{worldName}|{texture}|{bucketDim}";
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

        using var canvas = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(canvas))
        {
            g.Clear(Color.FromArgb(20, 34, 48));
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.SmoothingMode = SmoothingMode.None;

            double du = Math.Max(1e-9, u1 - u0);
            double dv = Math.Max(1e-9, v1 - v0);

            using var wrap = new ImageAttributes();
            wrap.SetWrapMode(WrapMode.TileFlipXY);
            foreach (var p in ws.Placements)
            {
                var d = p.Dest; var s = p.Src;
                if (d[2] <= u0 || d[0] >= u1 || d[3] <= v0 || d[1] >= v1) continue;
                double width = (d[2]-d[0])/du*outW, height = (d[3]-d[1])/dv*outH;
                int mip = (int)Math.Ceiling(Math.Max(width/Math.Max(.001,s[2]-s[0]), height/Math.Max(.001,s[3]-s[1])));
                var bmp = GetTileBitmap(worldName, ws, p.Texture, mip);
                if (bmp == null) throw new InvalidDataException("Missing satellite texture");
                var points = new[] {
                    new PointF((float)((d[0]-u0)/du*outW), (float)((d[1]-v0)/dv*outH)),
                    new PointF((float)((d[2]-u0)/du*outW), (float)((d[1]-v0)/dv*outH)),
                    new PointF((float)((d[0]-u0)/du*outW), (float)((d[3]-v0)/dv*outH)) };
                g.DrawImage(bmp, points, new RectangleF((float)(s[0]*bmp.Width), (float)(s[1]*bmp.Height),
                    (float)((s[2]-s[0])*bmp.Width), (float)((s[3]-s[1])*bmp.Height)), GraphicsUnit.Pixel, wrap);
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
