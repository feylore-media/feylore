param([string]$Executable,[string]$ArgumentsBase64,[long]$MemoryBytes,[int]$TimeoutMs)
$ErrorActionPreference='Stop'
# A suspended decoder is assigned before it executes. Closing this job kills
# the decoder; it never owns filesystem output paths or inherited stdin.
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class ArchiveJob {
 [StructLayout(LayoutKind.Sequential)] struct IO { public ulong a,b,c,d,e,f; }
 [StructLayout(LayoutKind.Sequential)] struct Basic { public long processTime,jobTime; public uint flags; public UIntPtr minWorking,maxWorking; public uint active; public UIntPtr affinity; public uint priority,scheduling; }
 [StructLayout(LayoutKind.Sequential)] struct Limits { public Basic basic; public IO io; public UIntPtr processMemory,jobMemory,peakProcess,peakJob; }
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Startup { public int cb; public string reserved,desktop,title; public int x,y,xSize,ySize,xCount,yCount,fill,flags; public short show,reserved2; public IntPtr reservedBytes,input,output,error; }
 [StructLayout(LayoutKind.Sequential)] struct Process { public IntPtr handle,thread; public uint id,threadId; }
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a,string n);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j,int c,ref Limits l,uint s);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref Startup si,out Process pi);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);
 [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr t);
 [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint t);
 [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr p,out uint code);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr p,uint code);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int id);
 static string Quote(string s) { var b=new StringBuilder("\""); int slashes=0; foreach(char c in s) { if(c=='\\') {slashes++;continue;} b.Append('\\',c=='"'?slashes*2+1:slashes);slashes=0;b.Append(c); } b.Append('\\',slashes*2);return b.Append('"').ToString(); }
 public static int Run(string exe,string[] args,ulong memory,uint timeout) {
  IntPtr job=CreateJobObject(IntPtr.Zero,null); Process p=new Process();
  try {
   Limits l=new Limits();l.basic.flags=0x2000|0x100|0x2;l.basic.processTime=(long)Math.Ceiling(timeout/1000.0)*10000000;l.processMemory=new UIntPtr(memory);
   if(job==IntPtr.Zero || !SetInformationJobObject(job,9,ref l,(uint)Marshal.SizeOf(l))) throw new Exception("Archive job limits unavailable");
   var cmd=new StringBuilder(Quote(exe));foreach(string arg in args) cmd.Append(" ").Append(Quote(arg));
   Startup si=new Startup();si.cb=Marshal.SizeOf(si);si.flags=0x100;si.input=IntPtr.Zero;si.output=GetStdHandle(-11);si.error=GetStdHandle(-12);
   if(!CreateProcess(exe,cmd,IntPtr.Zero,IntPtr.Zero,true,0x4|0x08000000,IntPtr.Zero,null,ref si,out p)) throw new Exception("Archive decoder unavailable");
   if(!AssignProcessToJobObject(job,p.handle)) throw new Exception("Archive job assignment failed");
   ResumeThread(p.thread);
   if(WaitForSingleObject(p.handle,timeout)!=0) return 124;
   uint result;GetExitCodeProcess(p.handle,out result);return (int)result;
  } finally { if(p.handle!=IntPtr.Zero) {TerminateProcess(p.handle,125);CloseHandle(p.handle);} if(p.thread!=IntPtr.Zero) CloseHandle(p.thread);if(job!=IntPtr.Zero) CloseHandle(job); }
 }
}
'@
$readerArgs=[string[]](ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgumentsBase64))))
exit ([ArchiveJob]::Run($Executable,$readerArgs,[uint64]$MemoryBytes,[uint32]$TimeoutMs))
