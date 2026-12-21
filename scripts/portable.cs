using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;

class Portable {
    // ProcessStartInfo on .NET Framework takes one Windows command line.
    static string Quote(string value) {
        return "\"" + Regex.Replace(value, "(\\\\*)(\"|$)", match =>
            match.Groups[1].Value + match.Groups[1].Value +
            (match.Groups[2].Value == "\"" ? "\\\"" : "")) + "\"";
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            var runtime = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime");
            var start = new ProcessStartInfo(Path.Combine(runtime, "VisualBrewRuntime.exe"));
            start.UseShellExecute = false;
#if CLI
            // Keep the caller's working directory for relative media paths.
            start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
            start.Arguments = Quote(Path.Combine(runtime, @"resources\app\packages\cli\dist\index.js"));
            foreach (string arg in args) start.Arguments += " " + Quote(arg);
            using (var child = Process.Start(start)) {
                child.WaitForExit();
                return child.ExitCode;
            }
#else
            start.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
            start.WorkingDirectory = runtime;
            Process.Start(start);
            return 0;
#endif
        } catch (Exception e) {
            var error = "无法启动 VisualBrew，请完整解压便携包并保留 runtime 目录。\n" + e.Message;
#if CLI
            Console.Error.WriteLine(error);
#else
            System.Windows.Forms.MessageBox.Show(error, "VisualBrew");
#endif
            return 1;
        }
    }
}
