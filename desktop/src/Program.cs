using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Windows;

namespace OpenRigDesktop
{
    internal static class Program
    {
        private const string OneByOnePngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

        [STAThread]
        public static int Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string editorDir = ResolveEditorDir(baseDir);
            string playerBundle = ResolvePlayerBundle(baseDir);
            string demoSourceDir = ResolveDemoSourceDir(baseDir);

            if (args != null && args.Length > 0 && args[0] == "--self-test")
            {
                return RunSelfTest(editorDir, playerBundle, demoSourceDir);
            }

            if (args != null && args.Length > 0 && args[0] == "--smoke-webview")
            {
                string target = args.Length > 1 ? ResolveProjectArg(args[1]) : EnsureDefaultDemoFolder(demoSourceDir, false);
                return RunWebViewSmoke(editorDir, playerBundle, demoSourceDir, target);
            }

            string initialProject = null;
            if (args != null && args.Length > 0 && !string.IsNullOrEmpty(args[0]))
            {
                initialProject = ResolveProjectArg(args[0]);
            }
            if (string.IsNullOrEmpty(initialProject))
            {
                initialProject = EnsureDefaultDemoFolder(demoSourceDir, false);
            }

            StudioServer server = new StudioServer(editorDir, playerBundle, initialProject);
            try
            {
                Application app = new Application();
                MainWindow win = new MainWindow(server, demoSourceDir, null);
                app.Run(win);
            }
            finally
            {
                server.Dispose();
            }
            return 0;
        }

        private static string ResolveEditorDir(string baseDir)
        {
            string bundled = Path.Combine(baseDir, "editor");
            if (File.Exists(Path.Combine(bundled, "index.html"))) return bundled;
            string dev = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "packages", "editor", "dist"));
            return dev;
        }

        private static string ResolvePlayerBundle(string baseDir)
        {
            string bundled = Path.Combine(baseDir, "player-bundle.js");
            if (File.Exists(bundled)) return bundled;
            return Path.GetFullPath(Path.Combine(baseDir, "..", "..", "packages", "renderer-webgl", "dist", "browser-bundle.js"));
        }

        private static string ResolveDemoSourceDir(string baseDir)
        {
            string bundled = Path.Combine(baseDir, "demo-project");
            if (File.Exists(Path.Combine(bundled, "rig.json"))) return bundled;
            string tmpDemo = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "tmp-demo"));
            if (File.Exists(Path.Combine(tmpDemo, "rig.json"))) return tmpDemo;
            return null;
        }

        private static string ResolveProjectArg(string arg)
        {
            try
            {
                string full = Path.GetFullPath(arg);
                if (Directory.Exists(full)) return full;
                if (File.Exists(full))
                {
                    string parent = Path.GetDirectoryName(full);
                    if (!string.IsNullOrEmpty(parent)) return parent;
                }
            }
            catch
            {
            }
            return null;
        }

        internal static string EnsureDefaultDemoFolder(string demoSourceDir, bool overwrite)
        {
            if (string.IsNullOrEmpty(demoSourceDir) || !Directory.Exists(demoSourceDir)) return null;
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string target = Path.Combine(localApp, "OpenRigStudio", "DefaultDemo");
            try
            {
                string rigPath = Path.Combine(target, "rig.json");
                if (overwrite || !File.Exists(rigPath))
                {
                    StudioServer.CopyDirectoryRecursive(demoSourceDir, target);
                }
                return target;
            }
            catch
            {
                return demoSourceDir;
            }
        }

        private static int RunWebViewSmoke(string editorDir, string playerBundle, string demoSourceDir, string initialProject)
        {
            bool ok = false;
            string msg = "Did not complete";
            StudioServer server = new StudioServer(editorDir, playerBundle, initialProject);
            try
            {
                Application app = new Application();
                MainWindow win = new MainWindow(server, demoSourceDir, delegate(bool s, string m)
                {
                    ok = s;
                    msg = m;
                });
                app.Run(win);
            }
            catch (Exception ex)
            {
                ok = false;
                msg = ex.Message;
            }
            finally
            {
                server.Dispose();
            }

            if (ok)
            {
                Console.WriteLine("WEBVIEW_SMOKE_OK " + msg);
                return 0;
            }
            Console.Error.WriteLine("WEBVIEW_SMOKE_FAIL " + msg);
            return 1;
        }

        private static int RunSelfTest(string editorDir, string playerBundle, string demoSourceDir)
        {
            if (!File.Exists(Path.Combine(editorDir, "index.html")))
            {
                Console.Error.WriteLine("SELF_TEST_FAIL: missing editor index.html at " + editorDir);
                return 1;
            }
            if (!File.Exists(playerBundle))
            {
                Console.Error.WriteLine("SELF_TEST_FAIL: missing player-bundle.js at " + playerBundle);
                return 2;
            }

            string tempProj = Path.Combine(Path.GetTempPath(), "openrig-desktop-selftest-" + Guid.NewGuid().ToString("N"));
            StudioServer server = null;
            try
            {
                Directory.CreateDirectory(tempProj);
                if (!string.IsNullOrEmpty(demoSourceDir) && File.Exists(Path.Combine(demoSourceDir, "rig.json")))
                {
                    StudioServer.CopyDirectoryRecursive(demoSourceDir, tempProj);
                }
                else
                {
                    Directory.CreateDirectory(Path.Combine(tempProj, "assets"));
                    File.WriteAllBytes(Path.Combine(tempProj, "assets", "dot.png"), Convert.FromBase64String(OneByOnePngBase64));
                    string minRig = "{\"schemaVersion\":\"0.4.0\",\"meta\":{\"name\":\"SelfTest\",\"canvasWidth\":64,\"canvasHeight\":64},\"assets\":{\"dot\":{\"path\":\"assets/dot.png\",\"width\":1,\"height\":1}},\"parameters\":[],\"nodes\":[],\"keyforms\":[],\"modifiers\":[],\"presets\":{}}";
                    File.WriteAllText(Path.Combine(tempProj, "rig.json"), minRig, new UTF8Encoding(false));
                }

                server = new StudioServer(editorDir, playerBundle, tempProj);

                // 1. GET /
                string indexHtml = HttpRequest("GET", server.BaseUrl + "/", null, null);
                if (indexHtml.IndexOf("id=\"root\"", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: GET / did not contain id=\"root\"");
                    return 3;
                }

                // 2. GET /api/project
                string rigText = HttpRequest("GET", server.BaseUrl + "/api/project", null, null);
                if (rigText.IndexOf("\"schemaVersion\"", StringComparison.Ordinal) < 0)
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: GET /api/project missing schemaVersion");
                    return 4;
                }

                // 3. PUT /api/project
                string putResp = HttpRequest("PUT", server.BaseUrl + "/api/project", "application/json", rigText);
                if (putResp.IndexOf("\"ok\":true", StringComparison.Ordinal) < 0)
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: PUT /api/project failed: " + putResp);
                    return 5;
                }

                // 4. POST /api/import-bundle
                string bundlePayload =
                    "{\"project\":{\"schemaVersion\":\"0.4.0\",\"meta\":{\"name\":\"BundleTest\",\"canvasWidth\":64,\"canvasHeight\":64}," +
                    "\"assets\":{\"test_dot\":{\"path\":\"assets/test_dot.png\",\"width\":1,\"height\":1}},\"parameters\":[],\"nodes\":[],\"keyforms\":[],\"modifiers\":[],\"presets\":{\"idle\":{}}}," +
                    "\"assets\":{\"test_dot\":\"data:image/png;base64," + OneByOnePngBase64 + "\"}}";
                string importResp = HttpRequest("POST", server.BaseUrl + "/api/import-bundle", "application/json", bundlePayload);
                if (importResp.IndexOf("\"assetUrls\"", StringComparison.Ordinal) < 0 ||
                    !File.Exists(Path.Combine(tempProj, "assets", "test_dot.png")))
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: POST /api/import-bundle failed: " + importResp);
                    return 6;
                }

                // 5. POST /api/export?singleFile=1
                string exportResp = HttpRequest("POST", server.BaseUrl + "/api/export?singleFile=1", "application/json", "{}");
                string outHtmlPath = Path.Combine(tempProj, "dist-player", "index.html");
                if (exportResp.IndexOf("\"ok\":true", StringComparison.Ordinal) < 0 || !File.Exists(outHtmlPath))
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: POST /api/export?singleFile=1 failed: " + exportResp);
                    return 7;
                }
                string exportedHtml = File.ReadAllText(outHtmlPath, Encoding.UTF8);
                if (exportedHtml.IndexOf("OpenRigPlayer", StringComparison.Ordinal) < 0)
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: exported index.html missing OpenRigPlayer");
                    return 8;
                }

                // 6. WebSocket /ws handshake
                if (!VerifyWebSocketHandshake(server.Port))
                {
                    Console.Error.WriteLine("SELF_TEST_FAIL: WebSocket /ws handshake failed");
                    return 9;
                }

                Console.WriteLine("SELF_TEST_OK port=" + server.Port);
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("SELF_TEST_FAIL: " + ex.Message);
                return 10;
            }
            finally
            {
                if (server != null) server.Dispose();
                try
                {
                    if (Directory.Exists(tempProj)) Directory.Delete(tempProj, true);
                }
                catch
                {
                }
            }
        }

        private static string HttpRequest(string method, string url, string contentType, string body)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = method;
            req.Proxy = null;
            req.Timeout = 10000;
            if (!string.IsNullOrEmpty(contentType))
            {
                req.ContentType = contentType;
            }
            if (body != null)
            {
                byte[] bytes = Encoding.UTF8.GetBytes(body);
                req.ContentLength = bytes.Length;
                using (Stream reqStream = req.GetRequestStream())
                {
                    reqStream.Write(bytes, 0, bytes.Length);
                }
            }
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private static bool VerifyWebSocketHandshake(int port)
        {
            string key = Convert.ToBase64String(Encoding.ASCII.GetBytes("openrig-selftest"));
            string expectedAccept = StudioServer.ComputeWebSocketAccept(key);
            using (TcpClient tcp = new TcpClient("127.0.0.1", port))
            {
                tcp.ReceiveTimeout = 5000;
                NetworkStream stream = tcp.GetStream();
                string req =
                    "GET /ws HTTP/1.1\r\n" +
                    "Host: 127.0.0.1:" + port + "\r\n" +
                    "Upgrade: websocket\r\n" +
                    "Connection: Upgrade\r\n" +
                    "Sec-WebSocket-Key: " + key + "\r\n" +
                    "Sec-WebSocket-Version: 13\r\n\r\n";
                byte[] reqBytes = Encoding.ASCII.GetBytes(req);
                stream.Write(reqBytes, 0, reqBytes.Length);
                stream.Flush();

                byte[] buf = new byte[2048];
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) return false;
                string resp = Encoding.ASCII.GetString(buf, 0, read);
                return resp.IndexOf("101 Switching Protocols", StringComparison.OrdinalIgnoreCase) >= 0 &&
                    resp.IndexOf(expectedAccept, StringComparison.Ordinal) >= 0;
            }
        }
    }
}
