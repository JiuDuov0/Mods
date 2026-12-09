using Entity;
using Redis.Interface;
using System.IO.Compression;

namespace ModsAPI.Services
{
    /// <summary>检查并更新 Mintcat 安装包。</summary>
    public class MintcatUpdateService
    {
        private readonly IRedisManageService _RedisManageService;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly IConfiguration _configuration;
        private readonly ILogger<MintcatUpdateService> _logger;
        private static readonly SemaphoreSlim _mintcatUpdateLock = new(1, 1);

        /// <summary>创建 Mintcat 更新服务。</summary>
        public MintcatUpdateService(IRedisManageService redisManageService, IHttpClientFactory httpClientFactory, IConfiguration configuration, ILogger<MintcatUpdateService> logger)
        {
            _RedisManageService = redisManageService;
            _httpClientFactory = httpClientFactory;
            _configuration = configuration;
            _logger = logger;
        }

        /// <summary>检查并更新安装包。</summary>
        public async Task<ResultEntity<bool>> UpdateAsync(CancellationToken cancellationToken = default)
        {
            // 尝试立即获取锁，避免请求堆积；拿不到就直接返回
            if (!await _mintcatUpdateLock.WaitAsync(0, cancellationToken))
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = "Mintcat 更新任务正在执行，请稍后重试" };
            }

            try
            {
                var destDir = _configuration["Mintcat:AssetsPath"] ?? @"C:\Web\dist\assets";
                Directory.CreateDirectory(destDir);
                var zipPath = Path.Combine(destDir, "mintcat.zip");
                var legacyZipPath = Path.Combine(destDir, "mintcat-BvUg5ULE.zip");
                var packageMissing = !File.Exists(zipPath);
                if (packageMissing && File.Exists(legacyZipPath))
                {
                    await CopyPackageAsync(legacyZipPath, zipPath, cancellationToken);
                }

                // 从文件名提取版本（示例：mintcat_0.5.0_x64-setup.exe）
                static string? GetVersionFromName(string name)
                {
                    var m = System.Text.RegularExpressions.Regex.Match(name ?? string.Empty, @"mintcat[_\-]?v?([0-9]+(?:\.[0-9]+)*)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    return m.Success ? m.Groups[1].Value : null;
                }

                string? localVersion = null;
                var localExeFiles = Directory.EnumerateFiles(destDir, "mintcat*.exe", SearchOption.TopDirectoryOnly)
                                             .Select(Path.GetFileName)
                                             .ToList();
                foreach (var f in localExeFiles)
                {
                    var v = GetVersionFromName(f);
                    if (v == null) continue;
                    if (localVersion == null)
                    {
                        localVersion = v;
                    }
                    else
                    {
                        int CompareVer(string a, string b)
                        {
                            if (a == null && b == null) return 0;
                            if (a == null) return -1;
                            if (b == null) return 1;
                            var aa = a.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
                            var bb = b.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
                            var len = Math.Max(aa.Length, bb.Length);
                            for (int i = 0; i < len; i++)
                            {
                                var av = i < aa.Length ? aa[i] : 0;
                                var bv = i < bb.Length ? bb[i] : 0;
                                if (av != bv) return av > bv ? 1 : -1;
                            }
                            return 0;
                        }

                        if (CompareVer(v, localVersion) > 0) localVersion = v;
                    }
                }

                var apiUrl = "https://api.github.com/repos/iriscats/mintcat/releases/latest";
                using var http = _httpClientFactory.CreateClient();
                http.DefaultRequestHeaders.UserAgent.ParseAdd("ModsAPI-Mintcat-Updater");
                http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github.v3+json");

                using var resp = await http.GetAsync(apiUrl, cancellationToken);
                if (!resp.IsSuccessStatusCode)
                    return new ResultEntity<bool> { ResultData = false, ResultMsg = $"无法获取 release 信息: {resp.StatusCode}" };

                var body = await resp.Content.ReadAsStringAsync(cancellationToken);
                var jo = Newtonsoft.Json.Linq.JObject.Parse(body);

                var latestVersion = (string?)jo["tag_name"];
                if (!string.IsNullOrWhiteSpace(latestVersion) && latestVersion.StartsWith("v", StringComparison.OrdinalIgnoreCase))
                    latestVersion = latestVersion.Substring(1);

                var assets = jo["assets"] as Newtonsoft.Json.Linq.JArray;
                if (assets == null || assets.Count == 0)
                    return new ResultEntity<bool> { ResultData = false, ResultMsg = "未在 release 中发现 assets" };

                Newtonsoft.Json.Linq.JToken? chosen = null;
                foreach (var a in assets)
                {
                    var name = (string?)a["name"];
                    if (string.IsNullOrWhiteSpace(name)) continue;
                    if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) &&
                        name.IndexOf("mintcat", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        chosen = a;
                        break;
                    }
                }

                if (chosen == null)
                {
                    foreach (var a in assets)
                    {
                        var name = (string?)a["name"];
                        if (string.IsNullOrWhiteSpace(name)) continue;
                        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                        {
                            chosen = a;
                            break;
                        }
                    }
                }

                if (chosen == null)
                    return new ResultEntity<bool> { ResultData = false, ResultMsg = "未找到可下载的 exe 资源" };

                var assetName = (string?)chosen["name"];
                var downloadUrl = (string?)chosen["browser_download_url"];
                if (string.IsNullOrWhiteSpace(downloadUrl) || string.IsNullOrWhiteSpace(assetName))
                    return new ResultEntity<bool> { ResultData = false, ResultMsg = "找到资源但无下载地址" };

                if (string.IsNullOrWhiteSpace(latestVersion))
                    latestVersion = GetVersionFromName(assetName);

                var redisKey = "mintcat:latest";
                string? redisVal = null;
                try
                {
                    redisVal = await _RedisManageService.GetAsync<string>(redisKey, 4).WaitAsync(cancellationToken);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "读取 Mintcat Redis 版本记录失败，将使用本地版本判断");
                }

                int CompareVersionsPublic(string a, string b)
                {
                    if (a == null && b == null) return 0;
                    if (a == null) return -1;
                    if (b == null) return 1;
                    var aa = a.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
                    var bb = b.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
                    var len = Math.Max(aa.Length, bb.Length);
                    for (int i = 0; i < len; i++)
                    {
                        var av = i < aa.Length ? aa[i] : 0;
                        var bv = i < bb.Length ? bb[i] : 0;
                        if (av != bv) return av > bv ? 1 : -1;
                    }
                    return 0;
                }

                var packageMatches = false;
                if (!packageMissing && File.Exists(zipPath))
                {
                    try
                    {
                        using var archive = ZipFile.OpenRead(zipPath);
                        var entry = archive.Entries.SingleOrDefault();
                        var packageVersion = entry == null ? null : GetVersionFromName(entry.Name);
                        packageMatches = entry != null && (string.Equals(entry.Name, assetName, StringComparison.OrdinalIgnoreCase) ||
                            (!string.IsNullOrWhiteSpace(packageVersion) && !string.IsNullOrWhiteSpace(latestVersion) && CompareVersionsPublic(packageVersion, latestVersion) >= 0));
                    }
                    catch (Exception ex) when (ex is IOException || ex is InvalidDataException || ex is InvalidOperationException)
                    {
                        _logger.LogWarning(ex, "读取 Mintcat 安装包失败，将重新下载");
                    }
                }

                if (packageMatches && !string.IsNullOrWhiteSpace(redisVal) &&
                    !string.IsNullOrWhiteSpace(latestVersion) && string.Equals(redisVal, latestVersion, StringComparison.Ordinal))
                {
                    await CopyPackageAsync(zipPath, legacyZipPath, cancellationToken);
                    return new ResultEntity<bool> { ResultData = true, ResultMsg = "已是最新版本（记录）" };
                }

                if (packageMatches && !string.IsNullOrWhiteSpace(localVersion) &&
                    !string.IsNullOrWhiteSpace(latestVersion) && CompareVersionsPublic(latestVersion, localVersion) <= 0)
                {
                    try
                    {
                        await _RedisManageService.SetAsync(redisKey, latestVersion, TimeSpan.FromHours(4), 4).WaitAsync(cancellationToken);
                    }
                    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                    {
                        throw;
                    }
                    catch (Exception ex)
                    {
                        _logger.LogWarning(ex, "写入 Mintcat Redis 版本记录失败");
                    }

                    await CopyPackageAsync(zipPath, legacyZipPath, cancellationToken);
                    return new ResultEntity<bool> { ResultData = true, ResultMsg = "已是最新版本（本地）" };
                }

                var filePath = Path.Combine(destDir, assetName);
                var tempExePath = Path.Combine(destDir, $"mintcat-{Guid.NewGuid():N}.tmp");
                var tempZipPath = Path.Combine(destDir, $"mintcat-{Guid.NewGuid():N}.tmp.zip");
                try
                {
                    using (var resp2 = await http.GetAsync(downloadUrl, HttpCompletionOption.ResponseHeadersRead, cancellationToken))
                    {
                        if (!resp2.IsSuccessStatusCode)
                            return new ResultEntity<bool> { ResultData = false, ResultMsg = $"下载失败: {resp2.StatusCode}" };

                        await using var fs = new FileStream(tempExePath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, true);
                        await resp2.Content.CopyToAsync(fs, cancellationToken);
                    }

                    File.Move(tempExePath, filePath, true);
                    await using (var fs = new FileStream(tempZipPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, true))
                    using (var archive = new ZipArchive(fs, ZipArchiveMode.Create))
                    {
                        var entry = archive.CreateEntry(assetName, CompressionLevel.SmallestSize);
                        await using var entryStream = entry.Open();
                        await using var source = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, true);
                        await source.CopyToAsync(entryStream, cancellationToken);
                    }

                    await ReplaceZipWithRetryAsync(tempZipPath, zipPath, cancellationToken);
                    await CopyPackageAsync(zipPath, legacyZipPath, cancellationToken);
                }
                finally
                {
                    TryDelete(tempExePath);
                    TryDelete(tempZipPath);
                }

                if (!string.IsNullOrWhiteSpace(latestVersion))
                {
                    try
                    {
                        await _RedisManageService.SetAsync(redisKey, latestVersion, TimeSpan.FromHours(4), 4).WaitAsync(cancellationToken);
                    }
                    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                    {
                        throw;
                    }
                    catch (Exception ex)
                    {
                        _logger.LogWarning(ex, "写入 Mintcat Redis 版本记录失败");
                    }
                }

                return new ResultEntity<bool> { ResultData = true, ResultMsg = "已下载并打包为 mintcat.zip" };
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = ex.Message };
            }
            finally
            {
                _mintcatUpdateLock.Release();
            }
        }

        private static async Task CopyPackageAsync(string sourcePath, string targetPath, CancellationToken cancellationToken)
        {
            var tempPath = Path.Combine(Path.GetDirectoryName(targetPath)!, $"mintcat-{Guid.NewGuid():N}.tmp.zip");
            try
            {
                await using (var source = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 81920, true))
                await using (var target = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, true))
                {
                    await source.CopyToAsync(target, cancellationToken);
                }
                await ReplaceZipWithRetryAsync(tempPath, targetPath, cancellationToken);
            }
            finally
            {
                TryDelete(tempPath);
            }
        }

        private static async Task ReplaceZipWithRetryAsync(string tempPath, string targetPath, CancellationToken cancellationToken)
        {
            const int maxReplaceRetryCount = 5;
            const int replaceRetryDelayMs = 200;
            for (var i = 1; ; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    if (File.Exists(targetPath))
                        File.Replace(tempPath, targetPath, null, ignoreMetadataErrors: true);
                    else
                        File.Move(tempPath, targetPath);
                    return;
                }
                catch (Exception ex) when ((ex is IOException || ex is UnauthorizedAccessException) && i < maxReplaceRetryCount)
                {
                    await Task.Delay(replaceRetryDelayMs * i, cancellationToken);
                }
            }
        }

        private static void TryDelete(string path)
        {
            try { File.Delete(path); } catch { }
        }
    }
}
