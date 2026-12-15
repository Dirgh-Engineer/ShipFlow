using System;
using System.IO;
using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Collections.Generic;

class ShipFlow {
 static string Ask(string label,bool secret=false){
  Console.Write(label+" > ");
  if(!secret)return Console.ReadLine().Trim();
  var input=new StringBuilder();
  while(true){
   var k=Console.ReadKey(true);
   if(k.Key==ConsoleKey.Enter)break;
   if(k.Key==ConsoleKey.Backspace){if(input.Length>0)input.Length--;}
   else if(!char.IsControl(k.KeyChar))input.Append(k.KeyChar);
  }
  Console.WriteLine();
  return input.ToString();
 }
 static void Require(bool ok){if(!ok)throw new Exception();}
 static int Main(string[] args){
  try{return Run(args);}
  catch{Console.Error.WriteLine("Operation stopped. Check inputs, drive permissions, tools and the setup guide.");return 1;}
 }
 static int Run(string[] args){
  var action=args.Length>0?args[0]:"Help";
  if(!Regex.IsMatch(action,"^(Setup|Backup|UpdatePassword|RestoreTest|RecoverLocal|Schedule)$")){
    Console.WriteLine("ShipFlow.exe Setup|Backup|UpdatePassword|RestoreTest|RecoverLocal|Schedule [D:\\ShipFlowBackups] [filename or HH:mm]");
    return 1;
  }
  var root=args.Length>1?args[1]:@"D:\ShipFlowBackups";
  Require(Regex.IsMatch(root,@"^[D-Zd-z]:\\[a-zA-Z0-9_-]+$"));
  var drive=new DriveInfo(root.Substring(0,1));
  Require(drive.DriveFormat=="NTFS"&&!Directory.Exists(Path.Combine(drive.RootDirectory.FullName,".git"))&&!File.Exists(Path.Combine(drive.RootDirectory.FullName,".git")));
  var sid=WindowsIdentity.GetCurrent().User;
  if(!Directory.Exists(root)){
   Require(action=="Setup");
   var acl=new DirectorySecurity();
   acl.SetAccessRuleProtection(true,false);
   acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
   Directory.CreateDirectory(root,acl);
  }
  Require(!File.GetAttributes(root).HasFlag(FileAttributes.ReparsePoint));
  var security=Directory.GetAccessControl(root);
  Require(security.AreAccessRulesProtected && sid.Equals(security.GetOwner(typeof(SecurityIdentifier))));
  foreach(FileSystemAccessRule rule in security.GetAccessRules(true,true,typeof(SecurityIdentifier)))Require(sid.Equals(rule.IdentityReference));
  foreach(var item in Directory.EnumerateFileSystemEntries(root))Require(!File.GetAttributes(item).HasFlag(FileAttributes.ReparsePoint)&&!Path.GetFileName(item).Equals(".git",StringComparison.OrdinalIgnoreCase));
  var config=Path.Combine(root,"local.dpapi");
  var marker=Path.Combine(root,"restore-tested");
  var json=new JavaScriptSerializer();
  var payload=new Dictionary<string,string>();
  if(action=="Setup"){
   Require(!File.Exists(config));
   var project=Ask("Project ref only");
   var host=Ask("Supabase session pooler or direct hostname only, no port");
   Require(Regex.IsMatch(project,"^[a-z0-9]{20}$"));
   bool direct=host=="db."+project+".supabase.co";
   Require(direct||Regex.IsMatch(host,@"^aws-[a-z0-9-]+\.pooler\.supabase\.com$"));
   var ca=Ask("Absolute path of Supabase CA PEM, or system (bundled Supabase CA for poolers)").Trim('"');
   if(ca!="system"){
    var cert=File.ReadAllText(ca);
    Require(cert.Contains("BEGIN CERTIFICATE")&&!cert.Contains("PRIVATE KEY"));
    ca=Path.Combine(root,"root.crt");
    File.WriteAllText(ca,cert);
   }
   var password=Ask("Database password (hidden)",true);
   var pass=Ask("Independent random backup passphrase from your password manager, 32+ characters (hidden)",true);
   Require(password.Length>0&&pass.Length>=32&&pass!=password&&pass==Ask("Confirm backup passphrase (hidden)",true));
   payload["host"]=host;payload["user"]=direct?"postgres":"postgres."+project;
   payload["ca"]=ca;payload["password"]=password;payload["pass"]=pass;
   var encrypted=ProtectedData.Protect(Encoding.UTF8.GetBytes(json.Serialize(payload)),null,DataProtectionScope.CurrentUser);
   using(var stream=new FileStream(config,FileMode.CreateNew))stream.Write(encrypted,0,encrypted.Length);
   Console.WriteLine("Saved with Windows current-user DPAPI. Run Backup next.");
   return 0;
  }
  if(action=="Schedule"){
   Require(File.Exists(config)&&File.Exists(marker)&&File.Exists(Path.Combine(root,File.ReadAllText(marker))));
   var time=args.Length>2?args[2]:"02:00";
   Require(Regex.IsMatch(time,"^([01][0-9]|2[0-3]):[0-5][0-9]$"));
   var exe=Process.GetCurrentProcess().MainModule.FileName;
   var scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service"));
   dynamic service=scheduler;
   service.Connect();
   dynamic task=service.NewTask(0);
   task.Settings.StartWhenAvailable=true;
   task.Settings.DisallowStartIfOnBatteries=false;
   task.Settings.StopIfGoingOnBatteries=false;
   task.Settings.ExecutionTimeLimit="PT1H";
   task.Settings.MultipleInstances=2;
   dynamic trigger=task.Triggers.Create(2);
   trigger.StartBoundary=DateTime.Today.ToString("yyyy-MM-dd")+"T"+time+":00";
   trigger.DaysInterval=1;
   dynamic command=task.Actions.Create(0);
   command.Path=exe;command.Arguments="Backup "+root;
   task.Principal.RunLevel=0;
   service.GetFolder("\\").RegisterTaskDefinition("ShipFlow Daily Backup",task,2,WindowsIdentity.GetCurrent().Name,null,3);
   Console.WriteLine("Daily task registered for the signed-in Windows account.");
   return 0;
  }
  if(action=="RestoreTest"||action=="RecoverLocal"){
   if(action=="RecoverLocal"){
    var recovery=Ask("New LOCAL recovery password, 32-100 random letters, digits, _ or - (hidden)",true);
    Require(Regex.IsMatch(recovery,"^[a-zA-Z0-9_-]{32,100}$")&&recovery==Ask("Confirm local password",true));
    payload["recoverPassword"]=recovery;
   }
   var files=Directory.GetFiles(root,"shipflow-*.sfpg");
   Array.Sort(files,StringComparer.Ordinal);
   payload["file"]=args.Length>2?args[2]:Path.GetFileName(files[files.Length-1]);
   payload["pass"]=Ask("Independent backup passphrase (hidden)",true);
  }else{
   payload=json.Deserialize<Dictionary<string,string>>(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(config),null,DataProtectionScope.CurrentUser)));
  }
  bool update=action=="UpdatePassword";
  if(update){
   var password=Ask("Current Supabase database password, raw and unquoted (hidden)",true);
   Require(password.Length>0&&password!=payload["pass"]);
   payload["password"]=password;
   action="Backup";
  }
  payload["root"]=root;
  var script=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"vault.mjs");
  var info=new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"nodejs\node.exe"),"\""+script+"\" "+action);
  info.UseShellExecute=false;info.RedirectStandardInput=true;
  info.EnvironmentVariables.Remove("NODE_OPTIONS");info.EnvironmentVariables.Remove("NODE_PATH");
  using(var child=Process.Start(info)){
    var bytes=Encoding.UTF8.GetBytes(json.Serialize(payload));
    child.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
    child.StandardInput.Close();child.WaitForExit();
    if(update&&child.ExitCode==0){
     payload.Remove("root");
     var encrypted=ProtectedData.Protect(Encoding.UTF8.GetBytes(json.Serialize(payload)),null,DataProtectionScope.CurrentUser);
     var temp=Path.Combine(root,Guid.NewGuid().ToString("N")+".dpapi");
     using(var stream=new FileStream(temp,FileMode.CreateNew)){stream.Write(encrypted,0,encrypted.Length);stream.Flush(true);}
     File.Replace(temp,config,null);
     Console.WriteLine("Saved verified database password with current-user DPAPI.");
    }
    if(child.ExitCode==0&&action=="RestoreTest")File.WriteAllText(marker,payload["file"]);
    return child.ExitCode;
  }
 }
}
