// app.cs — 铁路调度模拟器 桌面版
// 游戏（内联成单个 game.html）编译进 exe，运行时用内置 HTTP 服务 + WebView2 原生窗口打开，
// 不依赖任何外部 html / js / 浏览器标签页。WebView2 不可用时退回 Edge --app 独立窗口。
//
// 编译:
//   csc /target:winexe /out:"铁路调度模拟器.exe" /win32icon:icon.ico
//       /r:<...>\Microsoft.Web.WebView2.Core.dll /r:<...>\Microsoft.Web.WebView2.WinForms.dll
//       /res:game.html,game.html /res:WebView2Loader.dll,v2loader.dll
//       /res:Microsoft.Web.WebView2.Core.dll,wv2core.dll /res:Microsoft.Web.WebView2.WinForms.dll,wv2winforms.dll
//       app.cs

using System;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    internal const string Title = "铁路调度模拟器 · Rail Dispatch";
    internal static string Html;
    internal static int Port;
    static TcpListener _listener;

    // WebView2 用的固定端口：端口固定 => origin 固定 => localStorage 里的最高分才能留住
    static readonly int[] Ports = { 47311, 47312, 47313, 47314, 0 };

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool SetDllDirectory(string lpPathName);

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBox(IntPtr hWnd, string text, string caption, uint type);

    [DllImport("kernel32.dll")]
    static extern bool AttachConsole(int dwProcessId);

    // ---------------------------------------------------------------- 资源
    static Stream Res(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }

    internal static byte[] ResBytes(string name)
    {
        using (Stream s = Res(name))
        {
            if (s == null) throw new InvalidOperationException("缺少内置资源: " + name);
            using (var ms = new MemoryStream()) { s.CopyTo(ms); return ms.ToArray(); }
        }
    }

    static void HookAssemblyResolve()
    {
        AppDomain.CurrentDomain.AssemblyResolve += delegate (object sender, ResolveEventArgs e)
        {
            string n;
            try { n = new AssemblyName(e.Name).Name; } catch { return null; }
            string res = null;
            if (n == "Microsoft.Web.WebView2.Core") res = "wv2core.dll";
            else if (n == "Microsoft.Web.WebView2.WinForms") res = "wv2winforms.dll";
            if (res == null) return null;
            try { return Assembly.Load(ResBytes(res)); } catch { return null; }
        };
    }

    static void ExtractNativeLoader()
    {
        string dir = Path.Combine(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RailDispatchSimulator"),
            "native");
        Directory.CreateDirectory(dir);
        string dll = Path.Combine(dir, "WebView2Loader.dll");
        byte[] want = ResBytes("v2loader.dll");
        bool need = true;
        if (File.Exists(dll))
        {
            try { need = new FileInfo(dll).Length != want.Length; } catch { need = true; }
        }
        if (need)
        {
            try { File.WriteAllBytes(dll, want); } catch { }
        }
        SetDllDirectory(dir);
    }

    // ---------------------------------------------------------------- 内置 HTTP 服务
    static void StartServer()
    {
        foreach (int p in Ports)
        {
            try
            {
                var l = new TcpListener(IPAddress.Loopback, p);
                l.Start();
                _listener = l;
                Port = ((IPEndPoint)l.LocalEndpoint).Port;
                break;
            }
            catch { }
        }
        if (_listener == null) throw new InvalidOperationException("无法绑定本地端口");

        var t = new Thread(Loop) { IsBackground = true };
        t.Start();
    }

    static void Loop()
    {
        while (true)
        {
            TcpClient c;
            try { c = _listener.AcceptTcpClient(); } catch { return; }
            ThreadPool.QueueUserWorkItem(delegate (object o) { Serve((TcpClient)o); }, c);
        }
    }

    static void Serve(TcpClient c)
    {
        try
        {
            using (c)
            using (NetworkStream ns = c.GetStream())
            {
                ns.ReadTimeout = 4000;
                var sr = new StreamReader(ns, Encoding.ASCII);
                string line = sr.ReadLine();
                if (line == null) return;
                string h;
                while (!string.IsNullOrEmpty(h = sr.ReadLine())) { }

                string path = "/";
                string[] parts = line.Split(' ');
                if (parts.Length >= 2) path = parts[1];

                byte[] body;
                string status;
                if (path == "/" || path == "/index.html" || path.StartsWith("/?"))
                {
                    body = Encoding.UTF8.GetBytes(Html);
                    status = "200 OK";
                }
                else
                {
                    body = Encoding.UTF8.GetBytes("not found");
                    status = "404 Not Found";
                }
                string head = "HTTP/1.1 " + status + "\r\n"
                    + "Content-Type: text/html; charset=utf-8\r\n"
                    + "Content-Length: " + body.Length + "\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Connection: close\r\n\r\n";
                byte[] hb = Encoding.ASCII.GetBytes(head);
                ns.Write(hb, 0, hb.Length);
                ns.Write(body, 0, body.Length);
                ns.Flush();
            }
        }
        catch { }
    }

    internal static string Url { get { return "http://127.0.0.1:" + Port + "/"; } }

    // ---------------------------------------------------------------- 退回方案
    static string FindEdge()
    {
        string pf86 = Environment.GetEnvironmentVariable("ProgramFiles(x86)");
        string pf = Environment.GetEnvironmentVariable("ProgramFiles");
        string[] cands = new string[]
        {
            pf86 == null ? null : Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
            pf   == null ? null : Path.Combine(pf,   @"Microsoft\Edge\Application\msedge.exe"),
            pf   == null ? null : Path.Combine(pf,   @"Google\Chrome\Application\chrome.exe"),
            pf86 == null ? null : Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
        };
        foreach (string p in cands) if (p != null && File.Exists(p)) return p;
        return null;
    }

    static int RunFallback(string reason)
    {
        string edge = FindEdge();
        if (edge == null)
        {
            MessageBox(IntPtr.Zero,
                "这台机器上既没有 WebView2 运行时，也没找到 Edge / Chrome。\n\n" +
                "请安装 Microsoft Edge 后重试。\n\n(" + reason + ")",
                Title, 0x10);
            return 5;
        }
        string udd = Path.Combine(Path.GetTempPath(), "RailDispatchApp");
        string args = "--app=" + Url
            + " --user-data-dir=\"" + udd + "\""
            + " --window-size=1500,880 --no-first-run --no-default-browser-check"
            + " --disable-features=Translate";
        try
        {
            var psi = new System.Diagnostics.ProcessStartInfo(edge, args);
            psi.UseShellExecute = false;
            var p = System.Diagnostics.Process.Start(psi);
            if (p != null) p.WaitForExit();
            return 0;
        }
        catch (Exception e)
        {
            MessageBox(IntPtr.Zero, "启动失败：\n" + e.Message, Title, 0x10);
            return 6;
        }
    }

    // ---------------------------------------------------------------- 入口
    [STAThread]
    static int Main(string[] args)
    {
        bool check = args.Length > 0 && (args[0] == "--check" || args[0] == "-c");
        bool selfTest = args.Length > 0 && (args[0] == "--selftest");
        if (check || selfTest) AttachConsole(-1);

        string logFile = Path.Combine(Path.GetTempPath(), selfTest ? "raildispatch-selftest.txt" : "raildispatch-check.txt");
        var sb = new StringBuilder();

        try
        {
            HookAssemblyResolve();
            Html = Encoding.UTF8.GetString(ResBytes("game.html"));
            StartServer();
            sb.AppendLine("资源  : game.html " + Html.Length + " 字符");
            sb.AppendLine("服务  : " + Url);
        }
        catch (Exception e)
        {
            sb.AppendLine("FAIL 初始化: " + e.Message);
            try { File.WriteAllText(logFile, sb.ToString(), Encoding.UTF8); } catch { }
            if (!check && !selfTest) MessageBox(IntPtr.Zero, "初始化失败：\n" + e.Message, Title, 0x10);
            return 3;
        }

        if (check)
        {
            sb.AppendLine("结果  : OK");
            try { File.WriteAllText(logFile, sb.ToString(), Encoding.UTF8); } catch { }
            return 0;
        }

        try { ExtractNativeLoader(); } catch (Exception e) { sb.AppendLine("提示  : 释放 WebView2Loader 失败 " + e.Message); }

        try { SetProcessDPIAware(); } catch { }

        // 先探测 WebView2 运行时；不可用就直接走独立窗口方案
        string ver = null;
        try { ver = WebHost.RuntimeVersion(); } catch (Exception e) { sb.AppendLine("探测  : " + e.Message); }
        sb.AppendLine("WebView2: " + (string.IsNullOrEmpty(ver) ? "未检测到" : ver));

        if (string.IsNullOrEmpty(ver))
        {
            sb.AppendLine("结果  : 退回 Edge 独立窗口");
            try { File.WriteAllText(logFile, sb.ToString(), Encoding.UTF8); } catch { }
            return RunFallback("WebView2 运行时不可用");
        }

        bool ok = false;
        try { ok = WebHost.Run(selfTest, sb); }
        catch (Exception e) { sb.AppendLine("FAIL 窗口: " + e.Message); }

        if (!ok)
        {
            sb.AppendLine("结果  : 内置窗口未成功");
            try { File.WriteAllText(logFile, sb.ToString(), Encoding.UTF8); } catch { }
            if (selfTest) return 4;
            return RunFallback("内置窗口未能加载");
        }

        sb.AppendLine("结果  : OK");
        try { File.WriteAllText(logFile, sb.ToString(), Encoding.UTF8); } catch { }
        return 0;
    }
}

// ==================================================================== WebView2 宿主
// 单独放一个类：确保 Program.Main 的 JIT 不会提前引用 WebView2 类型，
// 从而让 AssemblyResolve 有机会从资源里加载。
internal static class WebHost
{
    public static string RuntimeVersion()
    {
        return Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString();
    }

    public static bool Run(bool selfTest, StringBuilder log)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var form = new Form();
        form.Text = Program.Title;
        form.Width = 1500;
        form.Height = 880;
        form.MinimumSize = new Size(1024, 640);
        form.StartPosition = FormStartPosition.CenterScreen;
        form.BackColor = Color.FromArgb(5, 8, 15);
        form.KeyPreview = false;
        try { form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        var web = new Microsoft.Web.WebView2.WinForms.WebView2();
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = Color.FromArgb(5, 8, 15);
        form.Controls.Add(web);

        bool loaded = false;

        form.Shown += async delegate
        {
            try
            {
                string udf = Path.Combine(
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RailDispatchSimulator"),
                    "WebView2");
                Directory.CreateDirectory(udf);

                var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(null, udf, null);
                await web.EnsureCoreWebView2Async(env);

                var core = web.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;
                core.Settings.IsPinchZoomEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.NewWindowRequested += delegate (object s, Microsoft.Web.WebView2.Core.CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
                core.ContainsFullScreenElementChanged += delegate
                {
                    form.FormBorderStyle = core.ContainsFullScreenElement
                        ? FormBorderStyle.None : FormBorderStyle.Sizable;
                    if (core.ContainsFullScreenElement)
                        form.WindowState = FormWindowState.Maximized;
                };
                core.NavigationCompleted += async delegate (object s, Microsoft.Web.WebView2.Core.CoreWebView2NavigationCompletedEventArgs e)
                {
                    loaded = true;
                    log.AppendLine("导航  : 已完成");
                    if (selfTest)
                    {
                        await System.Threading.Tasks.Task.Delay(1800);
                        log.AppendLine("标题  : " + core.DocumentTitle);
                        // 在页面里真正执行一段 JS，确认游戏脚本已经初始化
                        string probe = await core.ExecuteScriptAsync(
                            "(function(){try{return JSON.stringify({levels:TD.LEVELS.length," +
                            "cards:document.querySelectorAll('.lcard').length," +
                            "chapters:document.querySelectorAll('.chapter').length," +
                            "tut:TD.TUTORIAL_STEPS.length,build:typeof TD.Build," +
                            "foot:document.getElementById('menuFoot').textContent});}" +
                            "catch(e){return 'ERR '+e.message;}})()");
                        log.AppendLine("页面  : " + probe);
                        try { form.BeginInvoke(new Action(form.Close)); } catch { }
                    }
                };

                core.Navigate(Program.Url);
                log.AppendLine("导航  : " + Program.Url);
            }
            catch (Exception ex)
            {
                log.AppendLine("FAIL 导航: " + ex.Message);
                if (selfTest) { try { form.BeginInvoke(new Action(form.Close)); } catch { } }
                else
                {
                    // 交给 Main 走独立窗口退回流程
                    form.BeginInvoke(new Action(form.Close));
                }
            }
        };

        Application.Run(form);

        if (!loaded && !selfTest)
        {
            // 内置窗口没起来：退回 Edge / Chrome 独立窗口
            throw new Exception("内置窗口未能加载");
        }
        return loaded;
    }
}
