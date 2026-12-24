using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace OpenRigDesktop
{
    internal sealed class WsClient
    {
        public readonly TcpClient Tcp;
        public readonly NetworkStream Stream;
        public readonly object WriteLock = new object();

        public WsClient(TcpClient tcp, NetworkStream stream)
        {
            Tcp = tcp;
            Stream = stream;
        }
    }

    internal sealed class StudioServer : IDisposable
    {
        private const string WsMagicGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        private const long MaxBodyBytes = 256L * 1024L * 1024L;

        private static readonly Dictionary<string, string> MimeTypes = CreateMimeMap();
        private static readonly Regex DataUrlPrefixRegex = new Regex("^data:[^;]+;base64,", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex CloseScriptRegex = new Regex("</(script)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private readonly string _editorDir;
        private readonly string _playerBundlePath;
        private readonly TcpListener _listener;
        private readonly Thread _acceptThread;
        private readonly object _wsLock = new object();
        private readonly List<WsClient> _wsClients = new List<WsClient>();
        private readonly object _watchLock = new object();

        private FileSystemWatcher _watcher;
        private Timer _debounceTimer;
        private DateTime _suppressWatchUntil = DateTime.MinValue;
        private string _projectDir;
        private volatile bool _running;
        private bool _disposed;

        public int Port { get; private set; }

        public string BaseUrl
        {
            get { return "http://127.0.0.1:" + Port; }
        }

        public string ProjectDir
        {
            get { return _projectDir; }
        }

        public StudioServer(string editorDir, string playerBundlePath, string initialProjectDir)
        {
            _editorDir = Path.GetFullPath(editorDir);
            _playerBundlePath = Path.GetFullPath(playerBundlePath);
            SetProjectDir(initialProjectDir);

            _listener = new TcpListener(IPAddress.Loopback, 0);
            _listener.Start();
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _running = true;

            _acceptThread = new Thread(AcceptLoop);
            _acceptThread.IsBackground = true;
            _acceptThread.Start();
        }

        public void SetProjectDir(string dir)
        {
            string normalized = null;
            if (!string.IsNullOrEmpty(dir))
            {
                normalized = Path.GetFullPath(dir);
            }

            lock (_watchLock)
            {
                _projectDir = normalized;
                ResetWatcherLocked();
            }
        }

        private void ResetWatcherLocked()
        {
            if (_debounceTimer != null)
            {
                try { _debounceTimer.Dispose(); } catch { }
                _debounceTimer = null;
            }
            if (_watcher != null)
            {
                try
                {
                    _watcher.EnableRaisingEvents = false;
                    _watcher.Dispose();
                }
                catch { }
                _watcher = null;
            }

            if (string.IsNullOrEmpty(_projectDir) || !Directory.Exists(_projectDir))
            {
                return;
            }

            try
            {
                FileSystemWatcher watcher = new FileSystemWatcher(_projectDir, "rig.json");
                watcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName | NotifyFilters.CreationTime;
                watcher.Changed += OnRigFileChanged;
                watcher.Created += OnRigFileChanged;
                watcher.Renamed += OnRigFileChanged;
                watcher.EnableRaisingEvents = true;
                _watcher = watcher;
            }
            catch
            {
            }
        }

        private void OnRigFileChanged(object sender, FileSystemEventArgs e)
        {
            if (!_running) return;
            if (DateTime.UtcNow < _suppressWatchUntil) return;

            lock (_watchLock)
            {
                if (_debounceTimer != null)
                {
                    try { _debounceTimer.Dispose(); } catch { }
                }
                _debounceTimer = new Timer(OnWatchDebounced, null, 100, Timeout.Infinite);
            }
        }

        private void OnWatchDebounced(object state)
        {
            if (!_running) return;
            if (DateTime.UtcNow < _suppressWatchUntil) return;

            string projDir;
            lock (_watchLock)
            {
                projDir = _projectDir;
            }
            if (string.IsNullOrEmpty(projDir)) return;

            string rigPath = Path.Combine(projDir, "rig.json");
            if (!File.Exists(rigPath)) return;

            try
            {
                string rawJson = ReadAllTextShared(rigPath);
                if (string.IsNullOrEmpty(rawJson)) return;
                JavaScriptSerializer ser = CreateSerializer();
                object parsed = ser.DeserializeObject(rawJson);
                if (!(parsed is Dictionary<string, object>)) return;
                BroadcastWsText("{\"type\":\"project_updated\",\"eventType\":\"change\",\"project\":" + rawJson + "}");
            }
            catch
            {
            }
        }

        private static string ReadAllTextShared(string path)
        {
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                TcpClient client = null;
                try
                {
                    client = _listener.AcceptTcpClient();
                }
                catch
                {
                    if (!_running) break;
                    continue;
                }

                if (client != null)
                {
                    TcpClient captured = client;
                    ThreadPool.QueueUserWorkItem(delegate { HandleClient(captured); });
                }
            }
        }

        private void HandleClient(TcpClient client)
        {
            try
            {
                client.NoDelay = true;
                client.ReceiveTimeout = 60000;
                client.SendTimeout = 60000;

                NetworkStream stream = client.GetStream();
                byte[] headerBytes = ReadHeaders(stream);
                if (headerBytes == null || headerBytes.Length == 0)
                {
                    client.Close();
                    return;
                }

                string headerText = Encoding.ASCII.GetString(headerBytes);
                string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                if (lines.Length == 0 || string.IsNullOrEmpty(lines[0]))
                {
                    client.Close();
                    return;
                }

                string[] reqParts = lines[0].Split(' ');
                if (reqParts.Length < 2)
                {
                    SendError(stream, 400, "Bad Request", "Malformed request line");
                    client.Close();
                    return;
                }

                string method = reqParts[0].ToUpperInvariant();
                string rawTarget = reqParts[1];
                Dictionary<string, string> headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 1; i < lines.Length; i++)
                {
                    string line = lines[i];
                    if (line.Length == 0) break;
                    int colon = line.IndexOf(':');
                    if (colon > 0)
                    {
                        string k = line.Substring(0, colon).Trim();
                        string v = line.Substring(colon + 1).Trim();
                        headers[k] = v;
                    }
                }

                string rawPath = rawTarget;
                string query = "";
                int qIdx = rawTarget.IndexOf('?');
                if (qIdx >= 0)
                {
                    rawPath = rawTarget.Substring(0, qIdx);
                    query = rawTarget.Substring(qIdx + 1);
                }

                string pathname;
                try
                {
                    pathname = Uri.UnescapeDataString(rawPath);
                }
                catch
                {
                    SendError(stream, 400, "Bad Request", "Invalid URL encoding");
                    client.Close();
                    return;
                }

                string upgradeVal;
                if (method == "GET" && pathname == "/ws" &&
                    headers.TryGetValue("Upgrade", out upgradeVal) &&
                    upgradeVal.IndexOf("websocket", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    HandleWebSocket(client, stream, headers);
                    return;
                }

                if (method == "OPTIONS")
                {
                    SendBytes(stream, 204, "No Content", "text/plain", new byte[0], true);
                    client.Close();
                    return;
                }

                string expectVal;
                if (headers.TryGetValue("Expect", out expectVal) &&
                    expectVal.IndexOf("100-continue", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
                    stream.Write(cont, 0, cont.Length);
                    stream.Flush();
                }

                byte[] body = new byte[0];
                string clVal;
                if (headers.TryGetValue("Content-Length", out clVal))
                {
                    long contentLength;
                    if (!long.TryParse(clVal, out contentLength) || contentLength < 0 || contentLength > MaxBodyBytes)
                    {
                        SendJson(stream, 413, "Payload Too Large", "{\"error\":\"Invalid or oversized Content-Length\"}");
                        client.Close();
                        return;
                    }
                    if (contentLength > 0)
                    {
                        body = ReadExactBytes(stream, (int)contentLength);
                        if (body == null)
                        {
                            client.Close();
                            return;
                        }
                    }
                }

                RouteRequest(stream, method, pathname, query, body);
                client.Close();
            }
            catch
            {
                try { client.Close(); } catch { }
            }
        }

        private void RouteRequest(NetworkStream stream, string method, string pathname, string query, byte[] body)
        {
            string projDir;
            lock (_watchLock)
            {
                projDir = _projectDir;
            }

            if (pathname == "/api/project" && method == "GET")
            {
                if (string.IsNullOrEmpty(projDir))
                {
                    SendJson(stream, 404, "Not Found", "{\"error\":\"No active project directory\"}");
                    return;
                }
                string rigPath = Path.Combine(projDir, "rig.json");
                if (!File.Exists(rigPath))
                {
                    SendJson(stream, 404, "Not Found", "{\"error\":\"rig.json not found in active project directory\"}");
                    return;
                }
                byte[] bytes = File.ReadAllBytes(rigPath);
                SendBytes(stream, 200, "OK", "application/json; charset=utf-8", bytes, true);
                return;
            }

            if (pathname == "/api/project" && method == "PUT")
            {
                if (string.IsNullOrEmpty(projDir))
                {
                    SendJson(stream, 400, "Bad Request", "{\"error\":\"No active project directory\"}");
                    return;
                }
                try
                {
                    string jsonText = Encoding.UTF8.GetString(body);
                    JavaScriptSerializer ser = CreateSerializer();
                    object parsed = ser.DeserializeObject(jsonText);
                    if (!(parsed is Dictionary<string, object>))
                    {
                        SendJson(stream, 400, "Bad Request", "{\"error\":\"Project payload must be a JSON object\"}");
                        return;
                    }
                    Directory.CreateDirectory(projDir);
                    string rigPath = Path.Combine(projDir, "rig.json");
                    _suppressWatchUntil = DateTime.UtcNow.AddMilliseconds(450);
                    File.WriteAllText(rigPath, jsonText, new UTF8Encoding(false));
                    _suppressWatchUntil = DateTime.UtcNow.AddMilliseconds(450);
                    SendJson(stream, 200, "OK", "{\"ok\":true}");
                }
                catch (Exception ex)
                {
                    SendJson(stream, 400, "Bad Request", "{\"error\":" + JsonString(ex.Message) + "}");
                }
                return;
            }

            if (pathname == "/api/import-bundle" && method == "POST")
            {
                HandleImportBundle(stream, projDir, body);
                return;
            }

            if (pathname == "/api/export" && method == "POST")
            {
                HandleExport(stream, projDir, query);
                return;
            }

            if (pathname.StartsWith("/project/", StringComparison.Ordinal) && method == "GET")
            {
                if (string.IsNullOrEmpty(projDir))
                {
                    SendError(stream, 404, "Not Found", "No active project directory");
                    return;
                }
                string rel = pathname.Substring("/project/".Length).TrimStart('/');
                if (string.IsNullOrEmpty(rel))
                {
                    SendError(stream, 404, "Not Found", "Missing asset path");
                    return;
                }
                ServeStaticFile(stream, projDir, rel, true);
                return;
            }

            if ((method == "GET" || method == "HEAD") && pathname.StartsWith("/mediapipe/", StringComparison.Ordinal))
            {
                string mpRel = pathname.Substring("/mediapipe/".Length).TrimStart('/');
                string parentDir = Path.GetDirectoryName(_editorDir);
                if (!string.IsNullOrEmpty(parentDir) && !string.IsNullOrEmpty(mpRel))
                {
                    string mpDir = Path.Combine(parentDir, "mediapipe");
                    string fullRoot = Path.GetFullPath(mpDir);
                    string candidate = Path.GetFullPath(Path.Combine(fullRoot, mpRel.Replace('/', Path.DirectorySeparatorChar)));
                    if (IsWithinDir(fullRoot, candidate) && File.Exists(candidate))
                    {
                        ServeStaticFile(stream, mpDir, mpRel, false);
                        return;
                    }
                }
            }

            if (method == "GET" || method == "HEAD")
            {
                string rel = pathname.TrimStart('/');
                if (string.IsNullOrEmpty(rel))
                {
                    rel = "index.html";
                }
                ServeStaticFile(stream, _editorDir, rel, false);
                return;
            }

            SendError(stream, 404, "Not Found", "Route not found");
        }

        private void HandleImportBundle(NetworkStream stream, string projDir, byte[] body)
        {
            if (string.IsNullOrEmpty(projDir))
            {
                SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"No active project directory\"}");
                return;
            }

            try
            {
                string text = Encoding.UTF8.GetString(body);
                JavaScriptSerializer ser = CreateSerializer();
                Dictionary<string, object> root = ser.DeserializeObject(text) as Dictionary<string, object>;
                if (root == null || !root.ContainsKey("project"))
                {
                    SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Invalid import-bundle payload\"}");
                    return;
                }

                Dictionary<string, object> projectObj = root["project"] as Dictionary<string, object>;
                if (projectObj == null)
                {
                    SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"project must be an object\"}");
                    return;
                }

                Dictionary<string, object> projectAssets = null;
                if (projectObj.ContainsKey("assets") && projectObj["assets"] != null)
                {
                    projectAssets = projectObj["assets"] as Dictionary<string, object>;
                }
                if (projectAssets == null)
                {
                    projectAssets = new Dictionary<string, object>();
                }

                Dictionary<string, object> payloadAssets = new Dictionary<string, object>();
                if (root.ContainsKey("assets") && root["assets"] != null)
                {
                    payloadAssets = root["assets"] as Dictionary<string, object>;
                    if (payloadAssets == null)
                    {
                        SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"assets must be an object\"}");
                        return;
                    }
                }

                string absProj = Path.GetFullPath(projDir);
                Dictionary<string, string> declaredPaths = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (KeyValuePair<string, object> kv in projectAssets)
                {
                    Dictionary<string, object> def = kv.Value as Dictionary<string, object>;
                    if (def == null || !def.ContainsKey("path") || !(def["path"] is string))
                    {
                        SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Invalid asset entry: " + EscapeJsonText(kv.Key) + "\"}");
                        return;
                    }
                    string relPath = ((string)def["path"]).Replace('/', Path.DirectorySeparatorChar);
                    string targetPath = Path.GetFullPath(Path.Combine(absProj, relPath));
                    if (!IsWithinDir(absProj, targetPath))
                    {
                        SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Asset path escapes project directory\"}");
                        return;
                    }
                    declaredPaths[kv.Key] = (string)def["path"];
                }

                foreach (KeyValuePair<string, object> kv in payloadAssets)
                {
                    string relRaw;
                    if (!declaredPaths.TryGetValue(kv.Key, out relRaw))
                    {
                        SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Asset not declared in project.assets\"}");
                        return;
                    }
                    if (!(kv.Value is string))
                    {
                        SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Asset payload must be base64 string\"}");
                        return;
                    }
                    string targetPath = Path.GetFullPath(Path.Combine(absProj, relRaw.Replace('/', Path.DirectorySeparatorChar)));
                    if (!IsWithinDir(absProj, targetPath))
                    {
                        SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Asset path escapes project directory\"}");
                        return;
                    }
                }

                Directory.CreateDirectory(absProj);
                foreach (KeyValuePair<string, object> kv in payloadAssets)
                {
                    string relRaw = declaredPaths[kv.Key];
                    string targetPath = Path.GetFullPath(Path.Combine(absProj, relRaw.Replace('/', Path.DirectorySeparatorChar)));
                    string dataUrl = (string)kv.Value;
                    string base64 = DataUrlPrefixRegex.Replace(dataUrl, "");
                    byte[] bytes = Convert.FromBase64String(base64);
                    string parentDir = Path.GetDirectoryName(targetPath);
                    if (!string.IsNullOrEmpty(parentDir))
                    {
                        Directory.CreateDirectory(parentDir);
                    }
                    File.WriteAllBytes(targetPath, bytes);
                }

                Dictionary<string, string> assetUrls = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (KeyValuePair<string, string> kv in declaredPaths)
                {
                    assetUrls[kv.Key] = "/project/" + kv.Value.TrimStart('/').Replace('\\', '/');
                }

                string projectJson = ser.Serialize(projectObj);
                string assetUrlsJson = ser.Serialize(assetUrls);
                string rigPath = Path.Combine(absProj, "rig.json");

                _suppressWatchUntil = DateTime.UtcNow.AddMilliseconds(450);
                File.WriteAllText(rigPath, projectJson, new UTF8Encoding(false));
                _suppressWatchUntil = DateTime.UtcNow.AddMilliseconds(450);

                BroadcastWsText("{\"type\":\"project_updated\",\"eventType\":\"import-bundle\",\"project\":" + projectJson + "}");
                SendJson(stream, 200, "OK", "{\"ok\":true,\"project\":" + projectJson + ",\"assetUrls\":" + assetUrlsJson + "}");
            }
            catch (Exception ex)
            {
                SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":" + JsonString(ex.Message) + "}");
            }
        }

        private void HandleExport(NetworkStream stream, string projDir, string query)
        {
            if (string.IsNullOrEmpty(projDir))
            {
                SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"No active project directory\"}");
                return;
            }
            string absProj = Path.GetFullPath(projDir);
            string rigPath = Path.Combine(absProj, "rig.json");
            if (!File.Exists(rigPath))
            {
                SendJson(stream, 404, "Not Found", "{\"ok\":false,\"error\":\"rig.json not found\"}");
                return;
            }
            if (!File.Exists(_playerBundlePath))
            {
                SendJson(stream, 500, "Internal Server Error", "{\"ok\":false,\"error\":\"Missing player-bundle.js\"}");
                return;
            }

            try
            {
                bool singleFile = ParseQueryFlag(query, "singleFile");
                string outputDir = Path.Combine(absProj, "dist-player");
                Directory.CreateDirectory(outputDir);

                string rigRaw = File.ReadAllText(rigPath, Encoding.UTF8);
                JavaScriptSerializer ser = CreateSerializer();
                Dictionary<string, object> projectObj = ser.DeserializeObject(rigRaw) as Dictionary<string, object>;
                if (projectObj == null)
                {
                    SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Invalid rig.json\"}");
                    return;
                }

                string projectName = "动态立绘角色";
                if (projectObj.ContainsKey("meta"))
                {
                    Dictionary<string, object> metaObj = projectObj["meta"] as Dictionary<string, object>;
                    if (metaObj != null && metaObj.ContainsKey("name") && metaObj["name"] is string)
                    {
                        projectName = (string)metaObj["name"];
                    }
                }

                List<string> presetNames = new List<string>();
                if (projectObj.ContainsKey("presets"))
                {
                    Dictionary<string, object> presetsObj = projectObj["presets"] as Dictionary<string, object>;
                    if (presetsObj != null)
                    {
                        foreach (string key in presetsObj.Keys)
                        {
                            presetNames.Add(key);
                        }
                    }
                }

                Dictionary<string, string> assetEntries = new Dictionary<string, string>(StringComparer.Ordinal);
                Dictionary<string, object> assetsObj = null;
                if (projectObj.ContainsKey("assets"))
                {
                    assetsObj = projectObj["assets"] as Dictionary<string, object>;
                }

                string bundleSrc = File.ReadAllText(_playerBundlePath, Encoding.UTF8);
                string htmlPath = Path.Combine(outputDir, "index.html");

                if (singleFile)
                {
                    if (assetsObj != null)
                    {
                        foreach (KeyValuePair<string, object> kv in assetsObj)
                        {
                            Dictionary<string, object> def = kv.Value as Dictionary<string, object>;
                            if (def == null || !def.ContainsKey("path") || !(def["path"] is string)) continue;
                            string relRaw = (string)def["path"];
                            string absAsset = Path.GetFullPath(Path.Combine(absProj, relRaw.Replace('/', Path.DirectorySeparatorChar)));
                            if (!IsWithinDir(absProj, absAsset))
                            {
                                SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Asset path escapes project directory\"}");
                                return;
                            }
                            if (!File.Exists(absAsset))
                            {
                                SendJson(stream, 400, "Bad Request", "{\"ok\":false,\"error\":\"Missing asset file: " + EscapeJsonText(relRaw) + "\"}");
                                return;
                            }
                            string b64 = Convert.ToBase64String(File.ReadAllBytes(absAsset));
                            assetEntries[kv.Key] = "data:" + MimeForAsset(relRaw) + ";base64," + b64;
                        }
                    }
                }
                else
                {
                    File.Copy(rigPath, Path.Combine(outputDir, "rig.json"), true);
                    string srcAssetsDir = Path.Combine(absProj, "assets");
                    if (Directory.Exists(srcAssetsDir))
                    {
                        CopyDirectoryRecursive(srcAssetsDir, Path.Combine(outputDir, "assets"));
                    }
                    File.WriteAllText(Path.Combine(outputDir, "player.js"), bundleSrc, new UTF8Encoding(false));

                    if (assetsObj != null)
                    {
                        foreach (KeyValuePair<string, object> kv in assetsObj)
                        {
                            Dictionary<string, object> def = kv.Value as Dictionary<string, object>;
                            if (def == null || !def.ContainsKey("path") || !(def["path"] is string)) continue;
                            string relRaw = ((string)def["path"]).Replace('\\', '/');
                            assetEntries[kv.Key] = "./" + relRaw.TrimStart('/');
                        }
                    }
                }

                string html = BuildPlayerHtml(projectName, rigRaw, bundleSrc, assetEntries, presetNames, singleFile, ser);
                File.WriteAllText(htmlPath, html, new UTF8Encoding(false));

                string filesJson = singleFile
                    ? "[\"index.html\"]"
                    : "[\"index.html\",\"player.js\",\"rig.json\",\"assets/\"]";

                string respJson = "{\"ok\":true,\"outputDir\":" + JsonString(outputDir) +
                    ",\"htmlPath\":" + JsonString(htmlPath) +
                    ",\"files\":" + filesJson + "}";
                SendJson(stream, 200, "OK", respJson);
            }
            catch (Exception ex)
            {
                SendJson(stream, 500, "Internal Server Error", "{\"ok\":false,\"error\":" + JsonString(ex.Message) + "}");
            }
        }

        private static string BuildPlayerHtml(
            string projectName,
            string rigJsonRaw,
            string bundleSrc,
            Dictionary<string, string> assetEntries,
            List<string> presetNames,
            bool singleFile,
            JavaScriptSerializer ser)
        {
            Dictionary<string, string> presetLabels = new Dictionary<string, string>(StringComparer.Ordinal);
            presetLabels["default"] = "默认";
            presetLabels["blink"] = "闭眼";
            presetLabels["smile"] = "微笑";
            presetLabels["talk"] = "张嘴说话";
            presetLabels["look_left"] = "左看";
            presetLabels["look_right"] = "右看";
            presetLabels["look_up"] = "上看";
            presetLabels["look_down"] = "下看";
            presetLabels["breath_peak"] = "呼吸峰值";
            presetLabels["wind_sway"] = "微风吹拂";
            presetLabels["happy"] = "开心";
            presetLabels["wave"] = "挥手";
            presetLabels["shy"] = "害羞脸红";
            presetLabels["blush"] = "脸红";

            StringBuilder pills = new StringBuilder();
            for (int i = 0; i < presetNames.Count; i++)
            {
                string name = presetNames[i];
                string label;
                if (!presetLabels.TryGetValue(name, out label)) label = name;
                if (i > 0) pills.Append("\n      ");
                pills.Append("<button type=\"button\" class=\"preset-pill\" data-preset=\"");
                pills.Append(EscapeHtml(name));
                pills.Append("\">");
                pills.Append(EscapeHtml(label));
                pills.Append("</button>");
            }

            string playerScriptTag = singleFile
                ? "<script>" + EscapeInlineScript(bundleSrc) + "</script>"
                : "<script src=\"./player.js\"></script>";

            string projectLoaderJs = singleFile
                ? "const project = " + EscapeEmbeddedJson(rigJsonRaw) + ";"
                : "const rigResp = await fetch(\"./rig.json\");\n      const project = await rigResp.json();";

            string assetEntriesJson = EscapeEmbeddedJson(ser.Serialize(assetEntries));
            string presetKeysJson = EscapeEmbeddedJson(ser.Serialize(presetNames));

            StringBuilder sb = new StringBuilder();
            sb.Append("<!doctype html>\n");
            sb.Append("<html lang=\"zh-CN\">\n<head>\n");
            sb.Append("  <meta charset=\"utf-8\" />\n");
            sb.Append("  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n");
            sb.Append("  <title>");
            sb.Append(EscapeHtml(projectName));
            sb.Append(" — OpenRig 播放器</title>\n");
            sb.Append("  <style>\n");
            sb.Append("    * { box-sizing: border-box; }\n");
            sb.Append("    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #141619; color: #eceff4; font-family: system-ui, -apple-system, sans-serif; }\n");
            sb.Append("    body.transparent { background: transparent; }\n");
            sb.Append("    #stage { width: 100%; height: 100%; display: block; }\n");
            sb.Append("    #hud { position: fixed; right: 16px; bottom: 16px; max-width: calc(100vw - 32px); display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: rgba(28, 31, 36, 0.88); border: 1px solid #2e333d; padding: 8px 10px; border-radius: 8px; font-size: 12px; backdrop-filter: blur(8px); }\n");
            sb.Append("    .hud-group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }\n");
            sb.Append("    body.transparent #hud { display: none; }\n");
            sb.Append("    button { background: #252931; color: #eceff4; border: 1px solid #3a404c; border-radius: 4px; padding: 4px 10px; cursor: pointer; font-size: 12px; }\n");
            sb.Append("    button:hover { border-color: #38bdf8; }\n");
            sb.Append("    button.preset-pill.active, button.driver-toggle.active { border-color: #38bdf8; background: #1e3a5f; color: #e0f2fe; }\n");
            sb.Append("  </style>\n</head>\n<body>\n");
            sb.Append("  <canvas id=\"stage\"></canvas>\n");
            sb.Append("  <div id=\"hud\">\n");
            sb.Append("    <div id=\"preset-pills\" class=\"hud-group\">\n      ");
            sb.Append(pills.ToString());
            sb.Append("\n    </div>\n");
            sb.Append("    <div class=\"hud-group\">\n");
            sb.Append("      <span id=\"status\">视线跟随已开启</span>\n");
            sb.Append("      <button id=\"toggle\" type=\"button\">待机/跟随：开启</button>\n");
            sb.Append("      <button id=\"toggle-webcam\" class=\"driver-toggle\" type=\"button\">摄像头面捕：关</button>\n");
            sb.Append("      <button id=\"toggle-mic\" class=\"driver-toggle\" type=\"button\">麦克风口型：关</button>\n");
            sb.Append("      <button id=\"reset-pose\" type=\"button\">重置姿态</button>\n");
            sb.Append("    </div>\n  </div>\n  ");
            sb.Append(playerScriptTag);
            sb.Append("\n  <script>\n");
            sb.Append("    (async () => {\n");
            sb.Append("      const params = new URLSearchParams(location.search);\n");
            sb.Append("      const transparent = params.get(\"transparent\") === \"1\";\n");
            sb.Append("      const atlasParam = params.get(\"atlas\");\n");
            sb.Append("      const useAtlas = atlasParam === \"0\" ? false : atlasParam === \"1\" ? true : true;\n");
            sb.Append("      if (transparent) document.body.classList.add(\"transparent\");\n");
            sb.Append("      const canvas = document.getElementById(\"stage\");\n");
            sb.Append("      const resize = () => { const dpr = Math.min(2, window.devicePixelRatio || 1); canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr)); canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr)); };\n");
            sb.Append("      resize();\n      window.addEventListener(\"resize\", resize);\n");
            sb.Append("      ");
            sb.Append(projectLoaderJs);
            sb.Append("\n      const assetUrls = ");
            sb.Append(assetEntriesJson);
            sb.Append(";\n      const initialPresetKeys = ");
            sb.Append(presetKeysJson);
            sb.Append(";\n      const player = await window.OpenRigPlayer.createEmbeddedPlayer(canvas, { project, assetUrls, transparent, useAtlas });\n");
            sb.Append("      const statusEl = document.getElementById(\"status\");\n");
            sb.Append("      const toggleBtn = document.getElementById(\"toggle\");\n");
            sb.Append("      const webcamBtn = document.getElementById(\"toggle-webcam\");\n");
            sb.Append("      const micBtn = document.getElementById(\"toggle-mic\");\n");
            sb.Append("      const resetBtn = document.getElementById(\"reset-pose\");\n");
            sb.Append("      const pillsContainer = document.getElementById(\"preset-pills\");\n");
            sb.Append("      let tracking = true;\n      let webcamOn = false;\n      let micOn = false;\n      let activePreset = null;\n");
            sb.Append("      const loop = player.startLiveLoop({ transparent, onStatus: (text) => { statusEl.textContent = text; } });\n");
            sb.Append("      const PRESET_LABELS = ");
            sb.Append(EscapeEmbeddedJson(ser.Serialize(presetLabels)));
            sb.Append(";\n      const renderPresetPills = () => {\n");
            sb.Append("        const keys = Object.keys(project.presets || {});\n");
            sb.Append("        const names = keys.length > 0 ? keys : initialPresetKeys;\n");
            sb.Append("        pillsContainer.textContent = \"\";\n");
            sb.Append("        for (const name of names) {\n");
            sb.Append("          const label = PRESET_LABELS[name] || name;\n");
            sb.Append("          const pill = document.createElement(\"button\");\n");
            sb.Append("          pill.type = \"button\";\n");
            sb.Append("          pill.className = \"preset-pill\" + (activePreset === name ? \" active\" : \"\");\n");
            sb.Append("          pill.dataset.preset = name;\n");
            sb.Append("          pill.textContent = label;\n");
            sb.Append("          pill.addEventListener(\"click\", () => { activePreset = name; loop.setPose((project.presets && project.presets[name]) || {}); statusEl.textContent = \"姿态：\" + label; renderPresetPills(); });\n");
            sb.Append("          pillsContainer.appendChild(pill);\n        }\n      };\n      renderPresetPills();\n");
            sb.Append("      toggleBtn.addEventListener(\"click\", () => { tracking = !tracking; loop.setTracking(tracking); toggleBtn.textContent = tracking ? \"待机/跟随：开启\" : \"待机/跟随：待机\"; });\n");
            sb.Append("      webcamBtn.addEventListener(\"click\", async () => { const next = !webcamOn; webcamBtn.disabled = true; const ok = await loop.setWebcamTracking(next); if (ok) { webcamOn = next; webcamBtn.textContent = webcamOn ? \"摄像头面捕：开\" : \"摄像头面捕：关\"; webcamBtn.classList.toggle(\"active\", webcamOn); } else { webcamOn = false; webcamBtn.textContent = \"摄像头面捕：关\"; webcamBtn.classList.remove(\"active\"); } webcamBtn.disabled = false; });\n");
            sb.Append("      micBtn.addEventListener(\"click\", async () => { const next = !micOn; micBtn.disabled = true; const ok = await loop.setMicLipSync(next); if (ok) { micOn = next; micBtn.textContent = micOn ? \"麦克风口型：开\" : \"麦克风口型：关\"; micBtn.classList.toggle(\"active\", micOn); } else { micOn = false; micBtn.textContent = \"麦克风口型：关\"; micBtn.classList.remove(\"active\"); } micBtn.disabled = false; });\n");
            sb.Append("      resetBtn.addEventListener(\"click\", () => { activePreset = null; loop.setPose(null); statusEl.textContent = tracking ? \"视线跟随已开启\" : \"已重置姿态\"; renderPresetPills(); });\n");
            sb.Append("    })();\n  </script>\n</body>\n</html>\n");
            return sb.ToString();
        }

        private void HandleWebSocket(TcpClient tcp, NetworkStream stream, Dictionary<string, string> headers)
        {
            string wsKey;
            if (!headers.TryGetValue("Sec-WebSocket-Key", out wsKey) || string.IsNullOrEmpty(wsKey))
            {
                SendError(stream, 400, "Bad Request", "Missing Sec-WebSocket-Key");
                tcp.Close();
                return;
            }

            string acceptKey = ComputeWebSocketAccept(wsKey);
            string handshake =
                "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
            byte[] hsBytes = Encoding.ASCII.GetBytes(handshake);
            stream.Write(hsBytes, 0, hsBytes.Length);
            stream.Flush();

            tcp.ReceiveTimeout = 0;
            tcp.SendTimeout = 10000;

            WsClient wsClient = new WsClient(tcp, stream);
            lock (_wsLock)
            {
                _wsClients.Add(wsClient);
            }

            try
            {
                while (_running)
                {
                    int b0 = stream.ReadByte();
                    if (b0 < 0) break;
                    int b1 = stream.ReadByte();
                    if (b1 < 0) break;

                    int opcode = b0 & 0x0F;
                    bool masked = (b1 & 0x80) != 0;
                    long payloadLen = b1 & 0x7F;

                    if (payloadLen == 126)
                    {
                        byte[] ext = ReadExactBytes(stream, 2);
                        if (ext == null) break;
                        payloadLen = ((ext[0] << 8) | ext[1]);
                    }
                    else if (payloadLen == 127)
                    {
                        byte[] ext = ReadExactBytes(stream, 8);
                        if (ext == null) break;
                        payloadLen = 0;
                        for (int i = 0; i < 8; i++)
                        {
                            payloadLen = (payloadLen << 8) | ext[i];
                        }
                    }

                    if (payloadLen < 0 || payloadLen > 16 * 1024 * 1024)
                    {
                        break;
                    }

                    byte[] mask = null;
                    if (masked)
                    {
                        mask = ReadExactBytes(stream, 4);
                        if (mask == null) break;
                    }

                    byte[] payload = payloadLen > 0 ? ReadExactBytes(stream, (int)payloadLen) : new byte[0];
                    if (payload == null) break;

                    if (masked && mask != null)
                    {
                        for (int i = 0; i < payload.Length; i++)
                        {
                            payload[i] = (byte)(payload[i] ^ mask[i % 4]);
                        }
                    }

                    if (opcode == 0x8) // Close
                    {
                        SendWsFrame(wsClient, 0x8, new byte[0]);
                        break;
                    }
                    if (opcode == 0x9) // Ping
                    {
                        SendWsFrame(wsClient, 0xA, payload);
                    }
                }
            }
            catch
            {
            }
            finally
            {
                lock (_wsLock)
                {
                    _wsClients.Remove(wsClient);
                }
                try { tcp.Close(); } catch { }
            }
        }

        private void BroadcastWsText(string text)
        {
            byte[] payload = Encoding.UTF8.GetBytes(text);
            WsClient[] snapshot;
            lock (_wsLock)
            {
                snapshot = _wsClients.ToArray();
            }
            for (int i = 0; i < snapshot.Length; i++)
            {
                if (!SendWsFrame(snapshot[i], 0x1, payload))
                {
                    lock (_wsLock)
                    {
                        _wsClients.Remove(snapshot[i]);
                    }
                    try { snapshot[i].Tcp.Close(); } catch { }
                }
            }
        }

        private static bool SendWsFrame(WsClient client, byte opcode, byte[] payload)
        {
            try
            {
                using (MemoryStream ms = new MemoryStream())
                {
                    ms.WriteByte((byte)(0x80 | (opcode & 0x0F)));
                    int len = payload.Length;
                    if (len < 126)
                    {
                        ms.WriteByte((byte)len);
                    }
                    else if (len <= 65535)
                    {
                        ms.WriteByte(126);
                        ms.WriteByte((byte)((len >> 8) & 0xFF));
                        ms.WriteByte((byte)(len & 0xFF));
                    }
                    else
                    {
                        ms.WriteByte(127);
                        long l = len;
                        for (int i = 7; i >= 0; i--)
                        {
                            ms.WriteByte((byte)((l >> (i * 8)) & 0xFF));
                        }
                    }
                    if (len > 0)
                    {
                        ms.Write(payload, 0, len);
                    }
                    byte[] frame = ms.ToArray();
                    lock (client.WriteLock)
                    {
                        client.Stream.Write(frame, 0, frame.Length);
                        client.Stream.Flush();
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        internal static string ComputeWebSocketAccept(string key)
        {
            using (SHA1 sha1 = SHA1.Create())
            {
                byte[] hash = sha1.ComputeHash(Encoding.ASCII.GetBytes(key.Trim() + WsMagicGuid));
                return Convert.ToBase64String(hash);
            }
        }

        private void ServeStaticFile(NetworkStream stream, string rootDir, string relPath, bool noStore)
        {
            string normalizedRel = relPath.Replace('/', Path.DirectorySeparatorChar);
            string fullRoot = Path.GetFullPath(rootDir);
            string candidate = Path.GetFullPath(Path.Combine(fullRoot, normalizedRel));

            if (!IsWithinDir(fullRoot, candidate))
            {
                SendError(stream, 403, "Forbidden", "Access denied");
                return;
            }

            if (!File.Exists(candidate))
            {
                SendError(stream, 404, "Not Found", "File not found");
                return;
            }

            byte[] data = File.ReadAllBytes(candidate);
            string mime = MimeForPath(candidate);
            SendBytes(stream, 200, "OK", mime, data, noStore);
        }

        private static bool IsWithinDir(string root, string target)
        {
            string fullRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string fullTarget = Path.GetFullPath(target);
            return fullTarget.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase);
        }

        private static bool ParseQueryFlag(string query, string name)
        {
            if (string.IsNullOrEmpty(query)) return false;
            string[] pairs = query.Split('&');
            for (int i = 0; i < pairs.Length; i++)
            {
                string pair = pairs[i];
                int eq = pair.IndexOf('=');
                if (eq > 0)
                {
                    string k = Uri.UnescapeDataString(pair.Substring(0, eq));
                    string v = Uri.UnescapeDataString(pair.Substring(eq + 1));
                    if (string.Equals(k, name, StringComparison.OrdinalIgnoreCase))
                    {
                        return v == "1" || string.Equals(v, "true", StringComparison.OrdinalIgnoreCase);
                    }
                }
            }
            return false;
        }

        private static byte[] ReadHeaders(NetworkStream stream)
        {
            MemoryStream ms = new MemoryStream();
            int match = 0;
            while (ms.Length < 65536)
            {
                int b = stream.ReadByte();
                if (b < 0) return null;
                ms.WriteByte((byte)b);

                if ((match == 0 && b == '\r') ||
                    (match == 1 && b == '\n') ||
                    (match == 2 && b == '\r') ||
                    (match == 3 && b == '\n'))
                {
                    match++;
                    if (match == 4)
                    {
                        return ms.ToArray();
                    }
                }
                else
                {
                    match = (b == '\r') ? 1 : 0;
                }
            }
            return null;
        }

        private static byte[] ReadExactBytes(NetworkStream stream, int count)
        {
            byte[] buf = new byte[count];
            int offset = 0;
            while (offset < count)
            {
                int read = stream.Read(buf, offset, count - offset);
                if (read <= 0) return null;
                offset += read;
            }
            return buf;
        }

        private static void SendJson(NetworkStream stream, int code, string reason, string json)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(json);
            SendBytes(stream, code, reason, "application/json; charset=utf-8", bytes, true);
        }

        private static void SendError(NetworkStream stream, int code, string reason, string message)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(message);
            SendBytes(stream, code, reason, "text/plain; charset=utf-8", bytes, true);
        }

        private static void SendBytes(NetworkStream stream, int code, string reason, string contentType, byte[] body, bool noStore)
        {
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 ");
            sb.Append(code);
            sb.Append(' ');
            sb.Append(reason);
            sb.Append("\r\nContent-Type: ");
            sb.Append(contentType);
            sb.Append("\r\nContent-Length: ");
            sb.Append(body.Length);
            sb.Append("\r\nConnection: close\r\n");
            if (noStore)
            {
                sb.Append("Cache-Control: no-store\r\n");
            }
            sb.Append("\r\n");

            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (body.Length > 0)
            {
                stream.Write(body, 0, body.Length);
            }
            stream.Flush();
        }

        private static JavaScriptSerializer CreateSerializer()
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = int.MaxValue;
            return ser;
        }

        private static string EscapeEmbeddedJson(string rawJson)
        {
            return rawJson.Replace("<", "\\u003c");
        }

        private static string EscapeInlineScript(string js)
        {
            return CloseScriptRegex.Replace(js, "<\\/$1");
        }

        private static string EscapeHtml(string text)
        {
            if (text == null) return "";
            return text
                .Replace("&", "&amp;")
                .Replace("<", "&lt;")
                .Replace(">", "&gt;")
                .Replace("\"", "&quot;")
                .Replace("'", "&#39;");
        }

        private static string EscapeJsonText(string text)
        {
            if (text == null) return "";
            return text
                .Replace("\\", "\\\\")
                .Replace("\"", "\\\"")
                .Replace("\r", "\\r")
                .Replace("\n", "\\n")
                .Replace("\t", "\\t");
        }

        private static string JsonString(string text)
        {
            return "\"" + EscapeJsonText(text) + "\"";
        }

        private static string MimeForAsset(string assetPath)
        {
            string ext = Path.GetExtension(assetPath).ToLowerInvariant();
            switch (ext)
            {
                case ".png": return "image/png";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".webp": return "image/webp";
                case ".svg": return "image/svg+xml";
                case ".gif": return "image/gif";
                default: return "application/octet-stream";
            }
        }

        private static string MimeForPath(string filePath)
        {
            string ext = Path.GetExtension(filePath).ToLowerInvariant();
            string mime;
            if (MimeTypes.TryGetValue(ext, out mime)) return mime;
            return "application/octet-stream";
        }

        private static Dictionary<string, string> CreateMimeMap()
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            map[".html"] = "text/html; charset=utf-8";
            map[".htm"] = "text/html; charset=utf-8";
            map[".js"] = "application/javascript; charset=utf-8";
            map[".mjs"] = "application/javascript; charset=utf-8";
            map[".css"] = "text/css; charset=utf-8";
            map[".json"] = "application/json; charset=utf-8";
            map[".png"] = "image/png";
            map[".jpg"] = "image/jpeg";
            map[".jpeg"] = "image/jpeg";
            map[".webp"] = "image/webp";
            map[".svg"] = "image/svg+xml";
            map[".gif"] = "image/gif";
            map[".wasm"] = "application/wasm";
            map[".task"] = "application/octet-stream";
            map[".ico"] = "image/x-icon";
            return map;
        }

        internal static void CopyDirectoryRecursive(string srcDir, string dstDir)
        {
            Directory.CreateDirectory(dstDir);
            string[] files = Directory.GetFiles(srcDir);
            for (int i = 0; i < files.Length; i++)
            {
                string srcFile = files[i];
                string dstFile = Path.Combine(dstDir, Path.GetFileName(srcFile));
                File.Copy(srcFile, dstFile, true);
            }
            string[] dirs = Directory.GetDirectories(srcDir);
            for (int i = 0; i < dirs.Length; i++)
            {
                string subDir = dirs[i];
                CopyDirectoryRecursive(subDir, Path.Combine(dstDir, Path.GetFileName(subDir)));
            }
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _running = false;

            lock (_watchLock)
            {
                if (_debounceTimer != null)
                {
                    try { _debounceTimer.Dispose(); } catch { }
                    _debounceTimer = null;
                }
                if (_watcher != null)
                {
                    try
                    {
                        _watcher.EnableRaisingEvents = false;
                        _watcher.Dispose();
                    }
                    catch { }
                    _watcher = null;
                }
            }

            try { _listener.Stop(); } catch { }

            WsClient[] snapshot;
            lock (_wsLock)
            {
                snapshot = _wsClients.ToArray();
                _wsClients.Clear();
            }
            for (int i = 0; i < snapshot.Length; i++)
            {
                try { snapshot[i].Tcp.Close(); } catch { }
            }
        }
    }
}
