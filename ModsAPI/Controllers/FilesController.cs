using Entity;
using Entity.Approve;
using Entity.File;
using Entity.Mod;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using ModsAPI.tools;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Service.Interface;
using Swashbuckle.AspNetCore.Annotations;
using System;
using System.IO;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.Net.Http.Headers;

namespace ModsAPI.Controllers
{
    /// <summary>
    /// 文件相关API
    /// </summary>
    [Route("api/[controller]/[action]")]
    [ApiController]
    public class FilesController : ControllerBase
    {
        private readonly IAPILogService _IAPILogService;
        private readonly IHttpContextAccessor _IHttpContextAccessor;
        private readonly JwtHelper _JwtHelper;
        private readonly IConfiguration _IConfiguration;
        private readonly IFilesService _IFilesService;
        private readonly IModService _IModService;

        public FilesController(IAPILogService iAPILogService, IHttpContextAccessor iHttpContextAccessor, JwtHelper jwtHelper, IConfiguration configuration, IFilesService iFilesService, IModService iModService)
        {
            _IAPILogService = iAPILogService;
            _IHttpContextAccessor = iHttpContextAccessor;
            _JwtHelper = jwtHelper;
            _IConfiguration = configuration;
            _IFilesService = iFilesService;
            _IModService = iModService;
        }

        private bool CanDownload(string fileId)
        {
            var authenticated = User.Identity?.IsAuthenticated == true;
            var userId = authenticated ? User.FindFirst("UserId")?.Value : null;
            var isReviewer = !string.IsNullOrWhiteSpace(userId) && (User.IsInRole("Developer") || User.IsInRole("Auditors"));
            return _IFilesService.CanDownloadModFile(fileId, userId, isReviewer);
        }

        private string? GetStoredFilePath(FilesEntity file)
        {
            var configuredRoot = _IConfiguration["FilePath"];
            if (string.IsNullOrWhiteSpace(configuredRoot) || string.IsNullOrWhiteSpace(file.Path)) return null;

            try
            {
                var root = Path.GetFullPath(configuredRoot);
                var fullPath = Path.GetFullPath(file.Path);
                var relative = Path.GetRelativePath(root, fullPath);
                if (Path.IsPathRooted(relative) || relative == ".." || relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal) ||
                    relative == "." || (OperatingSystem.IsWindows() && relative.Contains(':')))
                    return null;

                // 不跟随目录或文件重解析点，防止记录路径通过链接逃出存储目录。
                if ((System.IO.File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0) return null;
                var current = root;
                foreach (var part in relative.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar))
                {
                    current = Path.Combine(current, part);
                    if ((System.IO.File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) return null;
                }
                return System.IO.File.Exists(fullPath) ? fullPath : null;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                return null;
            }
        }

        /// <summary>
        /// 上传Mod文件并提交审核
        /// </summary>
        [Authorize]
        [HttpPost(Name = "UploadMod")]
        [SwaggerOperation(Summary = "上传Mod文件", Description = "上传一个Mod文件和相关的JSON数据")]
        public async Task<ResultEntity<string>> UploadMod([SwaggerParameter(Description = "要上传的文件")] IFormFile file, [FromForm, SwaggerRequestBody(Description = "包含VersionId的JSON数据")] string VersionId)
        {
            var _token = Request.Headers["Authorization"].FirstOrDefault()?.Replace("Bearer ", "");
            var UserId = _JwtHelper.GetTokenStr(_token, "UserId");
            var UserRoleIDs = _JwtHelper.GetTokenStr(_token, "UserRoleIDs");
            var Role = _JwtHelper.GetTokenStr(_token, ClaimTypes.Role);
            await _IAPILogService.WriteLogAsync("FilesController/UploadMod", UserId, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());

            if (string.IsNullOrWhiteSpace(VersionId))
                return new ResultEntity<string> { ResultCode = 400, ResultMsg = "VersionId不能为空" };
            if (_IModService.GetByModVersionId(VersionId) == null)
                return new ResultEntity<string> { ResultCode = 400, ResultMsg = "VersionId错误" };
            if (_IModService.IsLoginUserMods(VersionId, UserId))
                return new ResultEntity<string> { ResultCode = 400, ResultMsg = "非本人Mod" };
            if (file == null || file.Length == 0)
                return new ResultEntity<string> { ResultCode = 400, ResultMsg = "文件不能为空" };

            var guid = Guid.NewGuid().ToString();
            var filetype = Path.GetExtension(file.FileName);
            var approveModVersionEntity = new ApproveModVersionEntity
            {
                ApproveModVersionId = Guid.NewGuid().ToString(),
                VersionId = VersionId,
                CreatedAt = DateTime.Now,
                Status = "0"
            };
            if (Role?.Contains("Dev") == true || Role?.Contains("Aud") == true)
            {
                approveModVersionEntity.UserId = UserId;
                approveModVersionEntity.Comments = "本人权限审批";
                approveModVersionEntity.ApprovedAt = DateTime.Now;
                approveModVersionEntity.Status = "20";
            }

            var entity = new FilesEntity
            {
                FilesId = guid,
                FilesType = filetype,
                FilesName = file.FileName,
                Size = file.Length.ToString(),
                Path = Path.Combine(_IConfiguration["FilePath"], guid + filetype),
                UserId = UserId,
                CreatedAt = DateTime.Now
            };

            var result = new ResultEntity<string>();

            if (file.Length > 1024 * 1024)
            {
                if (UserRoleIDs?.Contains("b156c735-fe7b-421a-4764-78867798ef42") == true ||
                    UserRoleIDs?.Contains("45166589-67eb-4012-abcc-817a0fa12c0e") == true)
                {
                    approveModVersionEntity.Status = "20";
                    if (file.Length > 50 * 1024 * 1024)
                    {
                        result.ResultCode = 400; result.ResultMsg = "文件大小不能超过50M"; return result;
                    }
                }
                else
                {
                    result.ResultCode = 400; result.ResultMsg = "文件大小不能超过1M"; return result;
                }
            }
            if (!new[] {
                "application/x-zip-compressed","application/zip","application/json","text/plain",
                "application/x-rar-compressed","application/vnd.rar"
            }.Contains(file.ContentType))
            {
                result.ResultCode = 400; result.ResultMsg = "文件格式错误"; return result;
            }

            try
            {
                var filePath = entity.Path;
                if (string.Equals(filetype, ".json", StringComparison.OrdinalIgnoreCase) || string.Equals(filetype, ".txt", StringComparison.OrdinalIgnoreCase))
                {
                    using var reader = new StreamReader(file.OpenReadStream());
                    var content = await reader.ReadToEndAsync();
                    try
                    {
                        var token = JsonConvert.DeserializeObject(content) as JToken;
                        if (token == null)
                            throw new Exception("JSON格式错误");
                        void Sanitize(JToken t)
                        {
                            if (t.Type == JTokenType.Object)
                                foreach (var p in ((JObject)t).Properties()) Sanitize(p.Value);
                            else if (t.Type == JTokenType.Array)
                                foreach (var v in (JArray)t) Sanitize(v);
                            else if (t.Type == JTokenType.String)
                            {
                                var val = t.Value<string>();
                                if (val != null && (val.Contains('\n') || val.Contains('\r')))
                                    ((JValue)t).Value = val.Replace("\r\n", " ").Replace("\n", " ").Replace("\r", " ");
                            }
                        }
                        Sanitize(token);
                        await System.IO.File.WriteAllTextAsync(filePath, token.ToString(Formatting.Indented));
                    }
                    catch (Exception ex)
                    {
                        result.ResultCode = 400; result.ResultMsg = "JSON格式错误: " + ex.Message; return result;
                    }

                    approveModVersionEntity.UserId = "0";
                    approveModVersionEntity.Comments = "json文件无需审批";
                    approveModVersionEntity.ApprovedAt = DateTime.Now;
                    approveModVersionEntity.Status = "20";
                }
                else
                {
                    await using var fs = new FileStream(filePath, FileMode.Create, FileAccess.Write, FileShare.None);
                    await file.CopyToAsync(fs);
                }

                if (_IFilesService.AddFilesAndApprove(entity, approveModVersionEntity))
                {
                    result.ResultCode = 200;
                    result.ResultMsg = "文件上传成功";
                    result.ResultData = guid + filetype;
                }
                else
                {
                    result.ResultCode = 500;
                    result.ResultMsg = "文件上传失败";
                }
            }
            catch (Exception ex)
            {
                result.ResultCode = 500;
                result.ResultMsg = "文件上传失败: " + ex.Message;
            }

            return result;
        }

        /// <summary>
        /// 下载文件（支持重复下载 / 断点续传 / 缓存验证）
        /// 请求示例：{"FileId":"xxxxx","NoCount":true}
        /// 说明：
        /// 1. FileId 必填
        /// 2. 支持 Range 头（例如：Range: bytes=0-1023）
        /// 3. 支持 If-None-Match / ETag 缓存，命中返回 304
        /// 4. 可通过传入 NoCount=true 跳过下载次数统计（重复下载不希望累计时）
        /// </summary>
        [HttpPost(Name = "DownloadFile")]
        [Authorize]
        public async Task<IActionResult> DownloadFile([FromBody] dynamic json)
        {
            var userId = User.FindFirst("UserId")?.Value;

            json = JsonConvert.DeserializeObject(Convert.ToString(json));
            string fileId = json.FileId;
            bool noCount = false;
            try { if (json.NoCount != null) bool.TryParse(json.NoCount.ToString(), out noCount); } catch { }

            if (string.IsNullOrWhiteSpace(fileId))
                return Ok(new ResultEntity<string> { ResultCode = 400, ResultMsg = "无FileId" });

            if (_IFilesService.CheckMod(fileId) == null)
                return Ok(new ResultEntity<string> { ResultCode = 400, ResultMsg = "作者已删除" });
            if (!CanDownload(fileId))
                return StatusCode(StatusCodes.Status403Forbidden, new ResultEntity<string> { ResultCode = 403, ResultMsg = "无权下载未审批版本" });

            var fileMeta = _IFilesService.GetFilesEntityById(fileId);
            if (fileMeta == null)
                return NotFound(new ResultEntity<string> { ResultCode = 404, ResultMsg = "文件元数据不存在" });

            var fullPath = GetStoredFilePath(fileMeta);
            if (fullPath == null)
                return NotFound(new ResultEntity<string> { ResultCode = 404, ResultMsg = "文件未找到" });
            var fileInfo = new FileInfo(fullPath);
            var etag = $"{fileInfo.Length:x}-{fileInfo.LastWriteTimeUtc.Ticks:x}";

            var inm = Request.Headers["If-None-Match"].ToString();
            if (!string.IsNullOrWhiteSpace(inm) && inm.Replace("\"", "") == etag)
            {
                Response.Headers[HeaderNames.ETag] = $"\"{etag}\"";
                return StatusCode(StatusCodes.Status304NotModified);
            }

            long start = 0;
            long end = fileInfo.Length - 1;
            bool isPartial = false;
            var rangeHeader = Request.Headers["Range"].ToString();
            if (!string.IsNullOrWhiteSpace(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase))
            {
                var range = rangeHeader.Substring(6).Split('-', StringSplitOptions.RemoveEmptyEntries);
                if (range.Length > 0 && long.TryParse(range[0], out var s)) start = s;
                if (range.Length > 1 && long.TryParse(range[1], out var e)) end = e;
                if (start < 0) start = 0;
                if (end >= fileInfo.Length) end = fileInfo.Length - 1;
                if (start <= end) isPartial = true;
            }

            var length = end - start + 1;
            if (length <= 0)
                return StatusCode(StatusCodes.Status416RangeNotSatisfiable);

            // 优化日志：仅在非分片或分片且为首片 (start == 0) 时写一次日志，避免大量分片请求产生重复日志
            try
            {
                var remoteIp = _IHttpContextAccessor.HttpContext?.Connection?.RemoteIpAddress?.ToString();
                var shouldLog = !isPartial || (isPartial && start == 0);
                if (shouldLog)
                {
                    await _IAPILogService.WriteLogAsync($"FilesController/DownloadFile FileId:{fileId}", userId, remoteIp);
                }
            }
            catch
            {
                // 写日志失败不影响下载
            }

            // 更新下载次数（可跳过）
            if (!noCount)
                _IFilesService.AddModDownLoadCount(fileId);

            var extension = Path.GetExtension(fullPath);
            var contentType = extension.ToLowerInvariant().TrimStart('.') switch
            {
                "zip" => "application/zip",
                "json" => "application/json",
                "png" => "image/png",
                "jpg" or "jpeg" => "image/jpeg",
                "txt" => "text/plain",
                "rar" => "application/x-rar-compressed",
                _ => "application/octet-stream"
            };

            var pureName = $"{fileId}{extension}";
            var safeName = Regex.Replace(pureName, @"[^\x20-\x7E]", "_");

            // 设置响应头（部分由 PhysicalFileResult 处理 Range）
            Response.Headers[HeaderNames.AcceptRanges] = "bytes";
            Response.Headers[HeaderNames.ETag] = $"\"{etag}\"";
            Response.Headers[HeaderNames.LastModified] = fileInfo.LastWriteTimeUtc.ToString("R");
            // 注意：PhysicalFileResult 会设置 Content-Disposition / Content-Length / 206 等；我们仍设置下载文件名
            var fileResult = new PhysicalFileResult(fullPath, contentType)
            {
                FileDownloadName = safeName,
                EnableRangeProcessing = true
            };

            // 返回 PhysicalFileResult，让框架/IIS 处理 Range 与分片（更可靠且性能更好）
            return fileResult;
        }

        /// <summary>
        /// 使用 HTTP GET 为指定文件标识发起下载，请求支持 Range 头以实现断点续传。
        /// </summary>
        /// <remarks>
        /// - 支持 HTTP Range（bytes=）部分内容请求，便于恢复中断下载或获取指定片段。
        /// - 记录一次下载日志并在需要时更新下载次数。
        /// - 当文件或元数据不存在、作者已删除或标识无效时返回相应错误。
        /// - 自动设置 ETag、Last-Modified、Accept-Ranges 等响应头以优化缓存与续传。
        /// </remarks>
        /// <param name="fileId">文件唯一标识。不能为空或仅包含空白字符。</param>
        /// <param name="noCount">是否跳过下载次数统计。默认值为 <see langword="false"/>。</param>
        /// <returns>
        /// 成功时返回文件结果（支持全量/分片下载）；失败时返回包含错误信息的响应，例如文件未找到或无效的文件标识
        /// </returns>
        [HttpGet]
        public async Task<IActionResult> DownloadFileGet([FromQuery] string fileId, [FromQuery] bool noCount = false)
        {
            if (string.IsNullOrWhiteSpace(fileId)) return Ok(new ResultEntity<string> { ResultCode = 400, ResultMsg = "无FileId" });
            if (_IFilesService.CheckMod(fileId) == null)
                return Ok(new ResultEntity<string> { ResultCode = 400, ResultMsg = "作者已删除" });
            if (!CanDownload(fileId))
                return StatusCode(StatusCodes.Status403Forbidden, new ResultEntity<string> { ResultCode = 403, ResultMsg = "无权下载未审批版本" });

            var fileMeta = _IFilesService.GetFilesEntityById(fileId);
            if (fileMeta == null)
                return NotFound(new ResultEntity<string> { ResultCode = 404, ResultMsg = "文件元数据不存在" });

            var fullPath = GetStoredFilePath(fileMeta);
            if (fullPath == null)
                return NotFound(new ResultEntity<string> { ResultCode = 404, ResultMsg = "文件未找到" });

            var fileInfo = new FileInfo(fullPath);
            var etag = $"{fileInfo.Length:x}-{fileInfo.LastWriteTimeUtc.Ticks:x}";

            // 客户端 IP（用于日志）
            var xff = Request.Headers["X-Forwarded-For"].FirstOrDefault();
            var clientIp = !string.IsNullOrWhiteSpace(xff) ? xff.Split(',')[0].Trim() : _IHttpContextAccessor.HttpContext?.Connection?.RemoteIpAddress?.ToString();

            // 获取请求方来源（仅 Origin/Referer；不要把 Host 当来源）
            string originHeader = Request.Headers["Origin"].FirstOrDefault()
                                  ?? Request.Headers["Referer"].FirstOrDefault()
                                  ?? string.Empty;

            string originNormalized;
            try
            {
                var uri = new Uri(originHeader);
                originNormalized = uri.GetLeftPart(UriPartial.Authority).TrimEnd('/').ToLowerInvariant();
            }
            catch
            {
                originNormalized = originHeader.TrimEnd('/').ToLowerInvariant();
            }

            var authHeader = Request.Headers["Authorization"].FirstOrDefault();
            var authToken = string.Empty;
            if (!string.IsNullOrWhiteSpace(authHeader))
            {
                authToken = authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                    ? authHeader.Substring("Bearer ".Length).Trim()
                    : authHeader.Trim();
            }
            var hasToken = !string.IsNullOrWhiteSpace(authToken);

            // 记录或拦截规则：
            // - 来自 http://localhost:1420 或 http://tauri.localhost ：Mintcat 日志
            // - 来自 https://modcat.top 或 http://localhost:5173 ：普通日志
            // - 无来源但带 token：普通日志
            // - 其他：403
            var mintcatOrigins = new[] { "http://localhost:1420", "http://tauri.localhost" };
            var normalOrigins = new[] { "https://modcat.top", "http://localhost:5173" };

            bool allowed = false;
            bool useMintcatMessage = false;

            if (string.IsNullOrWhiteSpace(originNormalized))
            {
                if (hasToken)
                {
                    allowed = true;
                }
            }
            else if (mintcatOrigins.Contains(originNormalized))
            {
                allowed = true;
                useMintcatMessage = true;
            }
            else if (normalOrigins.Contains(originNormalized))
            {
                allowed = true;
            }

            if (!allowed)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new ResultEntity<string>
                {
                    ResultCode = 403,
                    ResultMsg = "请求来源不允许"
                });
            }

            var inm = Request.Headers["If-None-Match"].ToString();
            if (!string.IsNullOrWhiteSpace(inm) && inm.Replace("\"", "") == etag)
            {
                Response.Headers[HeaderNames.ETag] = $"\"{etag}\"";
                return StatusCode(StatusCodes.Status304NotModified);
            }

            // 优化日志：仅在非分片或分片且为首片 (start == 0) 时写一次日志
            long start = 0;
            long end = fileInfo.Length - 1;
            bool isPartial = false;
            var rangeHeader = Request.Headers["Range"].ToString();
            if (!string.IsNullOrWhiteSpace(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase))
            {
                var range = rangeHeader.Substring(6).Split('-', StringSplitOptions.RemoveEmptyEntries);
                if (range.Length > 0 && long.TryParse(range[0], out var s)) start = s;
                if (range.Length > 1 && long.TryParse(range[1], out var e)) end = e;
                if (start < 0) start = 0;
                if (end >= fileInfo.Length) end = fileInfo.Length - 1;
                if (start <= end) isPartial = true;
            }

            var shouldLog = !isPartial || (isPartial && start == 0);
            if (shouldLog)
            {
                try
                {
                    var callerUserId = User.Identity?.IsAuthenticated == true ? User.FindFirst("UserId")?.Value : null;
                    if (useMintcatMessage)
                        await _IAPILogService.WriteLogAsync("Mintcat Download", callerUserId, clientIp);
                    else
                        await _IAPILogService.WriteLogAsync($"FilesController/DownloadFile FileId:{fileId}", callerUserId, clientIp);
                }
                catch
                {
                    // 写日志失败不影响下载流程
                }
            }

            if (!noCount)
                _IFilesService.AddModDownLoadCount(fileId);

            var extension = Path.GetExtension(fullPath);
            var contentType = extension.ToLowerInvariant().TrimStart('.') switch
            {
                "zip" => "application/zip",
                "json" => "application/json",
                "png" => "image/png",
                "jpg" or "jpeg" => "image/jpeg",
                "txt" => "text/plain",
                "rar" => "application/x-rar-compressed",
                _ => "application/octet-stream"
            };

            var pureName = $"{fileId}{extension}";
            var safeName = Regex.Replace(pureName, @"[^\x20-\x7E]", "_");

            Response.Headers[HeaderNames.AcceptRanges] = "bytes";
            Response.Headers[HeaderNames.ETag] = $"\"{etag}\"";
            Response.Headers[HeaderNames.LastModified] = fileInfo.LastWriteTimeUtc.ToString("R");

            // 如果请求带有 Range，则使用手动分片写入作为回退
            if (isPartial)
            {
                if (start > end)
                    return StatusCode(StatusCodes.Status416RangeNotSatisfiable);

                var length = end - start + 1;
                Response.StatusCode = StatusCodes.Status206PartialContent;
                Response.ContentType = contentType;
                Response.Headers[HeaderNames.ContentRange] = $"bytes {start}-{end}/{fileInfo.Length}";
                Response.ContentLength = length;
                Response.Headers[HeaderNames.ContentDisposition] = $"attachment; filename=\"{safeName}\"";

                const int bufferSize = 64 * 1024;
                var buffer = new byte[bufferSize];
                try
                {
                    await using var fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read);
                    fs.Seek(start, SeekOrigin.Begin);
                    long remaining = length;
                    while (remaining > 0)
                    {
                        var read = await fs.ReadAsync(buffer, 0, (int)Math.Min(buffer.Length, remaining));
                        if (read == 0) break;
                        await Response.Body.WriteAsync(buffer, 0, read);
                        remaining -= read;
                        await Response.Body.FlushAsync();
                    }
                }
                catch
                {
                    // 忽略写入期间的异常
                }

                return new EmptyResult();
            }

            // 不带 Range 的请求交由 PhysicalFileResult 处理
            var fileResult = new PhysicalFileResult(fullPath, contentType)
            {
                FileDownloadName = safeName,
                EnableRangeProcessing = true
            };

            return fileResult;
        }
    }
}