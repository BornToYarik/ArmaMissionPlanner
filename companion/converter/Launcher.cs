using System;
using System.IO;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Windows.Forms;
using System.Collections.Generic;
using System.IO.Compression;

public static class StudioLauncher {
 [STAThread] public static int Main(string[] args) {
  if(args.Length>0 && args[0]=="--convert")return Program.Main(args[1..]);
  if(args.Length==1 && args[0]=="--sat-worker")return SatelliteTileServer.Run();
  if(args.Length==3 && args[0]=="--project")return SurfaceProjection.Run(args[1],args[2]);
  if(args.Length==3 && args[0]=="--pack-brotli"){
   using var input=File.OpenRead(args[1]);using var file=File.Create(args[2]);using var packedStream=new BrotliStream(file,CompressionLevel.Optimal);input.CopyTo(packedStream);return 0;
  }
  ApplicationConfiguration.Initialize();
  string DefaultCacheDir(){
   var portable=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"WOG-Planner-Data"));
   try{Directory.CreateDirectory(portable);var probe=Path.Combine(portable,".write-test");File.WriteAllText(probe,"ok");File.Delete(probe);return portable;}
   catch{return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WOG-Planner");}
  }
  string SettingsPath(){
   var p=Path.Combine(AppContext.BaseDirectory,"planner-settings.json");
   try{using var _=File.Open(p,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.Read);return p;}
   catch{var dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WOG-Planner");Directory.CreateDirectory(dir);return Path.Combine(dir,"planner-settings.json");}
  }
  var settingsFile=SettingsPath();
  var folders=new List<string>();
  string cacheDir=DefaultCacheDir();
  int savedQuality=1;
  bool savedUpgradeWorld=false;
  try{
   if(File.Exists(settingsFile)&&new FileInfo(settingsFile).Length>2){
    using var doc=JsonDocument.Parse(File.ReadAllText(settingsFile));var root=doc.RootElement;
    if(root.TryGetProperty("cacheDir",out var cd)&&!string.IsNullOrWhiteSpace(cd.GetString()))cacheDir=cd.GetString();
    if(root.TryGetProperty("quality",out var q)&&q.TryGetInt32(out var qi)&&qi>=0&&qi<=2)savedQuality=qi;
    if(root.TryGetProperty("upgradeWorld",out var uw)&&(uw.ValueKind==JsonValueKind.True||uw.ValueKind==JsonValueKind.False))savedUpgradeWorld=uw.GetBoolean();
    if(root.TryGetProperty("folders",out var fl)&&fl.ValueKind==JsonValueKind.Array)foreach(var item in fl.EnumerateArray()){var s=item.GetString();if(!string.IsNullOrWhiteSpace(s)&&Directory.Exists(s)&&!folders.Contains(s))folders.Add(s);}
   }
  }catch{}
  string FormatFreeSpace(string dir){
   try{var rootPath=Path.GetPathRoot(Path.GetFullPath(dir));if(!string.IsNullOrEmpty(rootPath)){var di=new DriveInfo(rootPath);return $" (свободно {di.AvailableFreeSpace/(1024.0*1024*1024):F1} ГБ на {di.Name.TrimEnd('\\')})";}}catch{}
   return "";
  }
  void SaveSettings(int qIdx,bool upWorld){
   try{File.WriteAllText(settingsFile,JsonSerializer.Serialize(new{folders,cacheDir,quality=qIdx,upgradeWorld=upWorld},new JsonSerializerOptions{WriteIndented=true}));}catch{}
  }
  using var window=new Form{Text="WOG — 3D-планировщик",Width=820,Height=740,MinimumSize=new System.Drawing.Size(680,600)};
  var layout=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(16)};
  window.Controls.Add(layout);
  var log=new TextBox{Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical,Width=755,Height=230};
  var info=new Label{Text="1. Откройте PBO миссии.  2. При первом запуске укажите папку Arma 3 / модов и нажмите «Подготовить» (кэш сохраняется между запусками).",AutoSize=true};layout.Controls.Add(info);
  Button button(string title,int width=755){var b=new Button{Text=title,Width=width,Height=36};layout.Controls.Add(b);return b;}
  var open=button("Открыть файл миссии (.pbo)");
  var folderRow=new FlowLayoutPanel{FlowDirection=FlowDirection.LeftToRight,WrapContents=false,AutoSize=true,Margin=new Padding(0,2,0,2)};
  var add=new Button{Text="Добавить папку Arma 3 / модов",Width=530,Height=36};
  var clearFolders=new Button{Text="Очистить список папок",Width=219,Height=36};
  folderRow.Controls.Add(add);folderRow.Controls.Add(clearFolders);layout.Controls.Add(folderRow);
  var cacheLabel=new Label{Text="Папка кэша данных: "+cacheDir+FormatFreeSpace(cacheDir),AutoSize=true,Margin=new Padding(0,4,0,2)};layout.Controls.Add(cacheLabel);
  var changeCache=button("Изменить папку кэша данных (чтобы не занимать системный диск)…");
  var optsRow=new FlowLayoutPanel{FlowDirection=FlowDirection.LeftToRight,WrapContents=false,AutoSize=true,Margin=new Padding(0,4,0,2)};
  optsRow.Controls.Add(new Label{Text="Качество моделей и текстур:",AutoSize=true,Padding=new Padding(0,6,8,0)});
  var quality=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Width=160};quality.Items.AddRange(new object[]{"Низкий","Средний","Высокий"});quality.SelectedIndex=savedQuality;
  optsRow.Controls.Add(quality);layout.Controls.Add(optsRow);
  var upgradeWorld=new CheckBox{Text="Также заменить все деревья и здания острова из сборки (долго, 3–8 ГБ — обычно не требуется)",AutoSize=true,Checked=savedUpgradeWorld,Margin=new Padding(0,2,0,4)};
  layout.Controls.Add(upgradeWorld);
  var improve=button("Подготовить объекты и параметры миссии из сборки");var restore=button("Сбросить локальные модели миссии");
  layout.Controls.Add(new Label{Text="Игра и моды не изменяются. Повторно нажимать «Подготовить» при каждом запуске НЕ нужно — конфиги и готовые модели берутся из кэша.",AutoSize=true});layout.Controls.Add(log);
  foreach(var f in folders)log.AppendText("Папка сборки (из настроек): "+f+Environment.NewLine);
  Process worker=null;
  void output(string line){if(window.IsDisposed||!window.IsHandleCreated)return;window.BeginInvoke((Action)(()=>{if(line=="@@done"){improve.Enabled=true;open.Enabled=true;restore.Enabled=true;changeCache.Enabled=true;}else log.AppendText(line+Environment.NewLine);}));}
  void send(object value){try{worker.StandardInput.WriteLine(JsonSerializer.Serialize(value));worker.StandardInput.Flush();}catch(Exception e){MessageBox.Show(e.Message,"Ошибка утилиты");}}
  window.Shown+=(_,_)=>{
   try{Directory.CreateDirectory(cacheDir);var start=new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory,"WOG-Planner-Worker.exe"),"--worker"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};start.Environment["PYTHONIOENCODING"]="utf-8";start.Environment["WOG_PLANNER_CACHE"]=cacheDir;
    worker=new Process{StartInfo=start,EnableRaisingEvents=true};worker.OutputDataReceived+=(_,e)=>{if(e.Data!=null)output(e.Data);};worker.ErrorDataReceived+=(_,e)=>{if(e.Data!=null)output(e.Data);};worker.Start();worker.BeginOutputReadLine();worker.BeginErrorReadLine();
   }catch(Exception e){MessageBox.Show(e.Message,"Не удалось запустить утилиту");window.Close();}
  };
  open.Click+=(_,_)=>{using var dialog=new OpenFileDialog{Filter="Миссия Arma 3|*.pbo"};if(dialog.ShowDialog()==DialogResult.OK)send(new{open=dialog.FileName});};
  add.Click+=(_,_)=>{using var dialog=new FolderBrowserDialog{Description="Папка Arma 3 или модов",UseDescriptionForTitle=true};if(dialog.ShowDialog()==DialogResult.OK&&!folders.Contains(dialog.SelectedPath)){folders.Add(dialog.SelectedPath);SaveSettings(quality.SelectedIndex,upgradeWorld.Checked);log.AppendText("Добавлена папка: "+dialog.SelectedPath+Environment.NewLine);}};
  clearFolders.Click+=(_,_)=>{folders.Clear();SaveSettings(quality.SelectedIndex,upgradeWorld.Checked);log.AppendText("Список папок сборки очищен."+Environment.NewLine);};
  changeCache.Click+=(_,_)=>{using var dialog=new FolderBrowserDialog{Description="Выберите папку для хранения кэша моделей и карт",UseDescriptionForTitle=true,SelectedPath=cacheDir};if(dialog.ShowDialog()==DialogResult.OK){cacheDir=dialog.SelectedPath;Directory.CreateDirectory(cacheDir);cacheLabel.Text="Папка кэша данных: "+cacheDir+FormatFreeSpace(cacheDir);SaveSettings(quality.SelectedIndex,upgradeWorld.Checked);send(new{setCache=cacheDir});}};
  quality.SelectedIndexChanged+=(_,_)=>SaveSettings(quality.SelectedIndex,upgradeWorld.Checked);
  upgradeWorld.CheckedChanged+=(_,_)=>SaveSettings(quality.SelectedIndex,upgradeWorld.Checked);
  improve.Click+=(_,_)=>{if(folders.Count==0){MessageBox.Show("Выберите папку игры или модов.");return;}SaveSettings(quality.SelectedIndex,upgradeWorld.Checked);improve.Enabled=false;open.Enabled=false;restore.Enabled=false;changeCache.Enabled=false;send(new{upgrade=folders.ToArray(),quality=new[]{"low","medium","high"}[quality.SelectedIndex],upgradeWorld=upgradeWorld.Checked});};
  restore.Click+=(_,_)=>send(new{restore=true});
  window.FormClosed+=(_,_)=>{try{worker?.StandardInput.Close();if(worker!=null&&!worker.WaitForExit(1500))worker.Kill(true);}catch{}};
  Application.Run(window);worker?.Dispose();return 0;
 }
}
