using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using WinForms = System.Windows.Forms;
using MediaColor = System.Windows.Media.Color;
using DrawingColor = System.Drawing.Color;
using SysPath = System.IO.Path;

namespace OpenRigDesktop
{
    internal sealed class MainWindow : Window
    {
        private readonly StudioServer _server;
        private readonly string _demoSourceDir;
        private readonly WebView2 _web;
        private readonly TextBlock _projectLabel;
        private readonly Border _projectPill;
        private readonly Action<bool, string> _smokeCallback;

        private DispatcherTimer _smokeTimer;
        private int _smokeTicks;
        private bool _smokeDone;
        private bool _webReady;

        public MainWindow(StudioServer server, string demoSourceDir, Action<bool, string> smokeCallback)
        {
            _server = server;
            _demoSourceDir = demoSourceDir;
            _smokeCallback = smokeCallback;

            Title = "OpenRig 动绘工坊 v0.2.0";
            MinWidth = 980;
            MinHeight = 640;

            Rect area = SystemParameters.WorkArea;
            Width = Math.Min(1400, Math.Max(MinWidth, area.Width - 20));
            Height = Math.Min(880, Math.Max(MinHeight, area.Height - 20));
            WindowStartupLocation = WindowStartupLocation.Manual;
            Left = area.Left + (area.Width - Width) / 2;
            Top = area.Top + (area.Height - Height) / 2;

            if (_smokeCallback != null)
            {
                ShowInTaskbar = false;
                Left = -32000;
                Top = -32000;
            }

            Background = new SolidColorBrush(MediaColor.FromRgb(20, 22, 25));
            Foreground = new SolidColorBrush(MediaColor.FromRgb(236, 239, 244));
            AllowDrop = true;
            DragOver += OnWindowDragOver;
            Drop += OnWindowDrop;
            Closing += OnWindowClosing;

            Grid root = new Grid();
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(34) });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            Border topBar = new Border
            {
                Background = new SolidColorBrush(MediaColor.FromRgb(16, 19, 24)),
                BorderBrush = new SolidColorBrush(MediaColor.FromRgb(38, 43, 53)),
                BorderThickness = new Thickness(0, 0, 0, 1),
                Padding = new Thickness(10, 0, 10, 0)
            };

            Grid barGrid = new Grid();
            barGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            barGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            StackPanel leftPanel = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Center
            };

            Ellipse dot = new Ellipse
            {
                Width = 8,
                Height = 8,
                Fill = new SolidColorBrush(MediaColor.FromRgb(56, 189, 248)),
                Margin = new Thickness(0, 0, 7, 0),
                VerticalAlignment = VerticalAlignment.Center
            };
            leftPanel.Children.Add(dot);

            TextBlock brand = new TextBlock
            {
                Text = "OpenRig 动绘工坊",
                FontSize = 12,
                FontWeight = FontWeights.SemiBold,
                Foreground = new SolidColorBrush(MediaColor.FromRgb(236, 239, 244)),
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 10, 0)
            };
            leftPanel.Children.Add(brand);

            _projectLabel = new TextBlock
            {
                FontSize = 11.5,
                Foreground = new SolidColorBrush(MediaColor.FromRgb(186, 230, 253)),
                VerticalAlignment = VerticalAlignment.Center
            };
            _projectPill = new Border
            {
                Background = new SolidColorBrush(MediaColor.FromRgb(24, 32, 44)),
                BorderBrush = new SolidColorBrush(MediaColor.FromRgb(46, 56, 72)),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(4),
                Padding = new Thickness(8, 2, 8, 2),
                VerticalAlignment = VerticalAlignment.Center,
                Child = _projectLabel
            };
            leftPanel.Children.Add(_projectPill);
            Grid.SetColumn(leftPanel, 0);
            barGrid.Children.Add(leftPanel);

            StackPanel rightPanel = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Center
            };

            Button btnOpen = MakeBarButton("📂 打开工程");
            btnOpen.ToolTip = "选择包含 rig.json 的工程目录，或选定一个空文件夹用于保存导入的 PSD/PNG";
            btnOpen.Click += delegate { OpenProjectFolderDialog(); };
            rightPanel.Children.Add(btnOpen);

            Button btnDemo = MakeBarButton("✨ 示例工程");
            btnDemo.ToolTip = "切回内置示例立绘工程";
            btnDemo.Click += delegate { OpenDefaultDemoProject(); };
            rightPanel.Children.Add(btnDemo);

            Button btnReveal = MakeBarButton("📁 定位文件夹");
            btnReveal.ToolTip = "在资源管理器中打开当前工程目录";
            btnReveal.Click += delegate { RevealProjectFolder(); };
            rightPanel.Children.Add(btnReveal);

            Button btnReload = MakeBarButton("🔄 刷新");
            btnReload.ToolTip = "重新加载编辑器视图";
            btnReload.Click += delegate { ReloadEditor(); };
            rightPanel.Children.Add(btnReload);

            Button btnDevTools = MakeBarButton("🛠 调试");
            btnDevTools.ToolTip = "打开 WebView2 开发者工具";
            btnDevTools.Click += delegate { OpenDevTools(); };
            rightPanel.Children.Add(btnDevTools);

            Grid.SetColumn(rightPanel, 1);
            barGrid.Children.Add(rightPanel);

            topBar.Child = barGrid;
            Grid.SetRow(topBar, 0);
            root.Children.Add(topBar);

            _web = new WebView2();
            _web.DefaultBackgroundColor = DrawingColor.FromArgb(255, 20, 22, 25);
            DisableWebExternalDrop(_web);
            Grid.SetRow(_web, 1);
            root.Children.Add(_web);

            Content = root;
            UpdateProjectLabel();

            Loaded += delegate { InitWebViewAsync(); };
        }

        private static Button MakeBarButton(string text)
        {
            Button btn = new Button
            {
                Content = text,
                Height = 23,
                Margin = new Thickness(4, 0, 0, 0),
                Padding = new Thickness(8, 0, 8, 0),
                FontSize = 11.5,
                Cursor = Cursors.Hand,
                Background = new SolidColorBrush(MediaColor.FromRgb(30, 35, 44)),
                Foreground = new SolidColorBrush(MediaColor.FromRgb(220, 226, 236)),
                BorderBrush = new SolidColorBrush(MediaColor.FromRgb(50, 58, 72)),
                BorderThickness = new Thickness(1)
            };
            return btn;
        }

        private void UpdateProjectLabel()
        {
            string dir = _server.ProjectDir;
            if (string.IsNullOrEmpty(dir))
            {
                _projectLabel.Text = "独立模式（未绑定目录）";
                _projectPill.ToolTip = "拖入工程文件夹或点击「打开工程」绑定本地目录";
                return;
            }
            string name = SysPath.GetFileName(dir.TrimEnd(SysPath.DirectorySeparatorChar, SysPath.AltDirectorySeparatorChar));
            if (string.IsNullOrEmpty(name)) name = dir;
            if (string.Equals(name, "DefaultDemo", StringComparison.OrdinalIgnoreCase)) name = "内置示例";
            string rigPath = SysPath.Combine(dir, "rig.json");
            bool hasRig = File.Exists(rigPath);
            if (hasRig)
            {
                string metaName = ReadProjectMetaName(rigPath);
                string displayName = !string.IsNullOrEmpty(metaName) ? metaName : name;
                _projectLabel.Text = "当前工程：" + displayName;
            }
            else
            {
                _projectLabel.Text = name + "（等待导入）";
            }
            _projectPill.ToolTip = dir;
        }

        private static string ReadProjectMetaName(string rigPath)
        {
            try
            {
                string json = File.ReadAllText(rigPath, Encoding.UTF8);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = int.MaxValue;
                Dictionary<string, object> root = ser.DeserializeObject(json) as Dictionary<string, object>;
                if (root != null && root.ContainsKey("meta"))
                {
                    Dictionary<string, object> meta = root["meta"] as Dictionary<string, object>;
                    if (meta != null && meta.ContainsKey("name") && meta["name"] is string)
                    {
                        return (string)meta["name"];
                    }
                }
            }
            catch
            {
            }
            return null;
        }

        private void OpenProjectFolderDialog()
        {
            using (WinForms.FolderBrowserDialog dlg = new WinForms.FolderBrowserDialog())
            {
                dlg.Description = "选择工程文件夹（包含 rig.json，或空文件夹用于保存导入素材）";
                dlg.ShowNewFolderButton = true;
                if (!string.IsNullOrEmpty(_server.ProjectDir) && Directory.Exists(_server.ProjectDir))
                {
                    dlg.SelectedPath = _server.ProjectDir;
                }
                if (dlg.ShowDialog() == WinForms.DialogResult.OK && !string.IsNullOrEmpty(dlg.SelectedPath))
                {
                    SwitchProjectDirectory(dlg.SelectedPath);
                }
            }
        }

        private void OpenDefaultDemoProject()
        {
            string targetDir = Program.EnsureDefaultDemoFolder(_demoSourceDir, true);
            if (!string.IsNullOrEmpty(targetDir))
            {
                SwitchProjectDirectory(targetDir);
            }
        }

        private void SwitchProjectDirectory(string dir)
        {
            _server.SetProjectDir(dir);
            UpdateProjectLabel();
            ReloadEditor();
        }

        private void RevealProjectFolder()
        {
            string dir = _server.ProjectDir;
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("explorer.exe", "\"" + dir + "\"");
                psi.UseShellExecute = false;
                Process.Start(psi);
            }
            catch
            {
            }
        }

        private void ReloadEditor()
        {
            if (!_webReady || _web.CoreWebView2 == null) return;
            _web.CoreWebView2.Navigate(_server.BaseUrl + "/");
        }

        private void OpenDevTools()
        {
            if (!_webReady || _web.CoreWebView2 == null) return;
            _web.CoreWebView2.OpenDevToolsWindow();
        }

        private void OnWindowDragOver(object sender, DragEventArgs e)
        {
            if (e.Data.GetDataPresent(DataFormats.FileDrop))
            {
                e.Effects = DragDropEffects.Copy;
                e.Handled = true;
            }
        }

        private void OnWindowDrop(object sender, DragEventArgs e)
        {
            if (!e.Data.GetDataPresent(DataFormats.FileDrop)) return;
            string[] items = e.Data.GetData(DataFormats.FileDrop) as string[];
            if (items == null || items.Length == 0) return;

            string first = items[0];
            if (Directory.Exists(first))
            {
                SwitchProjectDirectory(first);
                return;
            }
            if (File.Exists(first))
            {
                string fileName = SysPath.GetFileName(first);
                if (string.Equals(fileName, "rig.json", StringComparison.OrdinalIgnoreCase))
                {
                    string parent = SysPath.GetDirectoryName(first);
                    if (!string.IsNullOrEmpty(parent))
                    {
                        SwitchProjectDirectory(parent);
                    }
                }
            }
        }

        private async void InitWebViewAsync()
        {
            try
            {
                string udf = ResolveUserDataFolder();
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, udf, null);
                await _web.EnsureCoreWebView2Async(env);

                _web.CoreWebView2.PermissionRequested += OnPermissionRequested;
                _web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
                _web.CoreWebView2.Settings.AreDevToolsEnabled = true;

                _webReady = true;
                _web.CoreWebView2.Navigate(_server.BaseUrl + "/");

                if (_smokeCallback != null)
                {
                    StartSmokePoll();
                }
            }
            catch (Exception ex)
            {
                if (_smokeCallback != null)
                {
                    FinishSmoke(false, "WebView2 init failed: " + ex.Message);
                }
                else
                {
                    MessageBox.Show(
                        "WebView2 初始化失败：" + ex.Message + "\n请确认系统已安装 Microsoft Edge WebView2 Runtime。",
                        "OpenRig 动绘工坊",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error);
                }
            }
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            if (e.Uri != null && e.Uri.StartsWith(_server.BaseUrl, StringComparison.OrdinalIgnoreCase))
            {
                if (e.PermissionKind == CoreWebView2PermissionKind.Camera ||
                    e.PermissionKind == CoreWebView2PermissionKind.Microphone)
                {
                    e.State = CoreWebView2PermissionState.Allow;
                    e.Handled = true;
                }
            }
        }

        private void StartSmokePoll()
        {
            _smokeTicks = 0;
            _smokeTimer = new DispatcherTimer();
            _smokeTimer.Interval = TimeSpan.FromMilliseconds(300);
            _smokeTimer.Tick += OnSmokeTick;
            _smokeTimer.Start();
        }

        private async void OnSmokeTick(object sender, EventArgs e)
        {
            if (_smokeDone) return;
            _smokeTicks++;
            if (_smokeTicks > 50) // 15s
            {
                FinishSmoke(false, "Timed out waiting for OpenRig editor canvas");
                return;
            }
            if (!_webReady || _web.CoreWebView2 == null) return;

            try
            {
                string js = "(function(){var c=document.querySelector('canvas');var t=document.body?document.body.innerText:'';return (c!==null&&t.indexOf('OpenRig')>=0)?'READY':'WAIT';})()";
                string result = await _web.CoreWebView2.ExecuteScriptAsync(js);
                if (result == "\"READY\"")
                {
                    FinishSmoke(true, "canvas mounted and OpenRig UI visible");
                }
            }
            catch
            {
            }
        }

        private void FinishSmoke(bool ok, string msg)
        {
            if (_smokeDone) return;
            _smokeDone = true;
            if (_smokeTimer != null)
            {
                _smokeTimer.Stop();
            }
            if (_smokeCallback != null)
            {
                _smokeCallback(ok, msg);
            }
            Close();
        }

        private static void DisableWebExternalDrop(WebView2 web)
        {
            try
            {
                PropertyInfo prop = typeof(WebView2).GetProperty("AllowExternalDrop", BindingFlags.Public | BindingFlags.Instance);
                if (prop != null && prop.CanWrite)
                {
                    prop.SetValue(web, false, null);
                }
            }
            catch
            {
            }
        }

        internal static string ResolveUserDataFolder()
        {
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[]
            {
                SysPath.Combine(localApp, "OpenRigStudio", "WebView2Data"),
                SysPath.Combine(baseDir, "webview2-data"),
                SysPath.Combine(SysPath.GetTempPath(), "OpenRigStudio-WebView2")
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                string dir = candidates[i];
                try
                {
                    Directory.CreateDirectory(dir);
                    string probe = SysPath.Combine(dir, ".write-probe");
                    File.WriteAllText(probe, "ok", Encoding.ASCII);
                    File.Delete(probe);
                    return dir;
                }
                catch
                {
                }
            }
            return SysPath.Combine(SysPath.GetTempPath(), "OpenRigStudio-WebView2");
        }

        private void OnWindowClosing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            if (_smokeTimer != null)
            {
                try { _smokeTimer.Stop(); } catch { }
            }
            try { _web.Dispose(); } catch { }
            try { _server.Dispose(); } catch { }
        }
    }
}
