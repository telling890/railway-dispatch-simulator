// launcher.cs — 铁路调度模拟器 启动器
// 编译: csc /target:winexe /win32icon:icon.ico /out:"启动游戏.exe" launcher.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

static class Program
{
    [DllImport("kernel32.dll")]
    static extern bool AttachConsole(int dwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBox(IntPtr hWnd, string text, string caption, uint type);

    const uint MB_ICONERROR = 0x10;
    const uint MB_ICONINFORMATION = 0x40;

    [STAThread]
    static int Main(string[] args)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string index = Path.Combine(baseDir, "index.html");

        bool quiet = args.Length > 0 && (args[0] == "--check" || args[0] == "-c");
        bool showPath = args.Length > 0 && (args[0] == "--where" || args[0] == "-w");

        if (quiet || showPath)
        {
            AttachConsole(-1);
            if (!File.Exists(index))
            {
                Console.WriteLine("MISSING " + index);
                return 2;
            }
            Console.WriteLine(quiet ? "OK " + index : new Uri(index).AbsoluteUri);
            return 0;
        }

        if (!File.Exists(index))
        {
            MessageBox(IntPtr.Zero,
                "找不到 index.html。\n\n" +
                "请把本程序放在游戏文件夹里（和 index.html 同一层），\n" +
                "或者直接双击 index.html 开始游戏。",
                "铁路调度模拟器", MB_ICONERROR);
            return 2;
        }

        try
        {
            Process.Start(new ProcessStartInfo(index) { UseShellExecute = true });
            return 0;
        }
        catch (Exception)
        {
            // 默认浏览器没关联时，退回显式调用 Edge / Chrome
            string[] cands = new string[]
            {
                Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
                Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
                Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
                Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
                Environment.ExpandEnvironmentVariables(@"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe")
            };
            foreach (string p in cands)
            {
                if (!File.Exists(p)) continue;
                try
                {
                    Process.Start(new ProcessStartInfo(p, "\"" + index + "\"") { UseShellExecute = true });
                    return 0;
                }
                catch { }
            }
            MessageBox(IntPtr.Zero,
                "没能打开浏览器。\n\n请手动双击游戏文件夹里的 index.html。",
                "铁路调度模拟器", MB_ICONERROR);
            return 3;
        }
    }
}
