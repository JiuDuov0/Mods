using Entity;
using Entity.User;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Cors;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ModsAPI.tools;
using Newtonsoft.Json;
using ModsAPI.Services;
using Service.Interface;
using Service.Realization;
using System.Web;

namespace ModsAPI.Controllers
{
    /// <summary>
    /// 登录api
    /// </summary>
    [Route("api/[controller]/[action]")]
    [ApiController]
    public class LoginController : ControllerBase
    {
        private readonly IUserService _IUserService;
        private readonly JwtHelper _JwtHelper;
        private readonly IHttpContextAccessor _IHttpContextAccessor;
        private readonly IAPILogService _IAPILogService;
        private readonly IMailService _IMailService;
        private readonly ILoginGuardService _loginGuard;

        /// <summary>
        /// 初始化 LoginController 类的新实例，并注入用户认证、JWT 令牌生成、HTTP 上下文访问、API 日志记录和邮件发送所需的服务。
        /// </summary>
        /// <param name="iUserService">用于处理用户相关操作的服务实例，如用户验证和信息查询。</param>
        /// <param name="jwtHelper">用于生成和验证 JWT 令牌的辅助工具实例。</param>
        /// <param name="iHttpContextAccessor">用于访问当前 HTTP 请求上下文的服务实例。</param>
        /// <param name="iAPILogService">用于记录 API 调用日志的服务实例。</param>
        /// <param name="iMailService">用于发送邮件通知的服务实例。</param>
        public LoginController(IUserService iUserService, JwtHelper jwtHelper, IHttpContextAccessor iHttpContextAccessor, IAPILogService iAPILogService, IMailService iMailService, ILoginGuardService loginGuard)
        {
            _IUserService = iUserService;
            _JwtHelper = jwtHelper;
            _IHttpContextAccessor = iHttpContextAccessor;
            _IAPILogService = iAPILogService;
            _IMailService = iMailService;
            _loginGuard = loginGuard;
        }

        /// <summary>
        /// 登录api
        /// </summary>
        /// <param name="json">LoginAccount=账号（Email），Password=密码 json示例：{"LoginAccount":"","Password":""}</param>
        /// <returns></returns>
        [HttpPost(Name = "UserLogin")]
        [EnableRateLimiting("Concurrency")]
        public ResultEntity<ResponseToken> UserLogin([FromBody] dynamic json)
        {
            #region 记录访问
            _IAPILogService.WriteLogAsync("LoginController/UserLogin", (string)json.LoginAccount, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            json = JsonConvert.DeserializeObject(Convert.ToString(json));
            #endregion

            #region 验证一下传过来的是什么鬼东西
            if ((string)json.LoginAccount == "" || (string)json.LoginAccount == null)
            {
                return new ResultEntity<ResponseToken> { ResultMsg = "请检查账号或密码" };
            }
            if ((string)json.Password == "" || (string)json.Password == null)
            {
                return new ResultEntity<ResponseToken> { ResultMsg = "请检查账号或密码" };
            }
            #endregion

            string account = (string)json.LoginAccount;
            if (account.Length > 320) return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "请检查账号或密码" };
            var guardAccount = _IUserService.GetCanonicalLoginAccount(account);
            var attempt = _loginGuard.BeginAttempt(guardAccount);
            if (attempt.Count > 5) return new ResultEntity<ResponseToken> { ResultCode = 429, ResultMsg = "尝试次数过多，请稍后再试" };
            var UserInfo = _IUserService.Login(account, (string)json.Password);
            if (UserInfo != null && UserInfo.UserId != null)
            {
                _loginGuard.CompleteSuccess(guardAccount, attempt);
                return new ResultEntity<ResponseToken> { ResultData = _JwtHelper.CreateToken(UserInfo) };
            }
            return new ResultEntity<ResponseToken> { ResultMsg = "账号或密码错误" };
        }

        /// <summary>
        /// 创建80年后过期的token
        /// </summary>
        /// <param name="json">LoginAccount=账号（Email），Password=密码 json示例：{"LoginAccount":"","Password":""}</param>
        /// <returns></returns>
        [HttpPost(Name = "CreateToken")]
        [EnableRateLimiting("Concurrency")]
        [Authorize]
        public async Task<ResultEntity<ResponseToken>> CreateToken([FromBody] dynamic json)
        {
            #region 记录访问
            var token = Request.Headers["Authorization"].FirstOrDefault()?.Replace("Bearer ", "");
            var UserId = _JwtHelper.GetTokenStr(token, "UserId");
            _IAPILogService.WriteLogAsync("LoginController/CreateToken", UserId, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            json = JsonConvert.DeserializeObject(Convert.ToString(json));
            #endregion

            #region 验证一下传过来的是什么鬼东西
            if ((string)json.LoginAccount == "" || (string)json.LoginAccount == null)
            {
                return new ResultEntity<ResponseToken> { ResultMsg = "请检查账号或密码" };
            }
            if ((string)json.Password == "" || (string)json.Password == null)
            {
                return new ResultEntity<ResponseToken> { ResultMsg = "请检查账号或密码" };
            }
            #endregion

            string account = (string)json.LoginAccount;
            if (account.Length > 320) return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "请检查账号或密码" };
            var guardAccount = _IUserService.GetCanonicalLoginAccount(account);
            var attempt = _loginGuard.BeginAttempt(guardAccount);
            if (attempt.Count > 5) return new ResultEntity<ResponseToken> { ResultCode = 429, ResultMsg = "尝试次数过多，请稍后再试" };
            var UserInfo = _IUserService.Login(account, (string)json.Password);
            if (UserInfo != null && UserInfo.UserId != null)
            {
                _loginGuard.CompleteSuccess(guardAccount, attempt);
                //if (!string.IsNullOrWhiteSpace(UserInfo.Token))
                //{
                //    return new ResultEntity<ResponseToken>() { ResultData = new ResponseToken() { Token = UserInfo.Token } };
                //}
                var res = _JwtHelper.CreateYearsToken(UserInfo);
                UserInfo.Token = res.Token;
                UserInfo.Password = null;
                await _IUserService.UpdateUserAsync(UserInfo);
                return new ResultEntity<ResponseToken> { ResultData = res };
            }
            return new ResultEntity<ResponseToken> { ResultMsg = "账号或密码错误" };
        }

        /// <summary>
        /// 创建用户并登录
        /// </summary>
        /// <param name="json">LoginAccount=账号（Email），Password=密码，NickName=昵称 json示例：{"LoginAccount":"","NickName":"","Password":""}</param>
        /// <returns></returns>
        [HttpPost(Name = "UserRegister")]
        [EnableRateLimiting("Concurrency")]
        public ResultEntity<ResponseToken> UserRegister([FromBody] dynamic json)
        {
            #region 记录访问
            _IAPILogService.WriteLogAsync("LoginController/UserRegister", (string)json.LoginAccount, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            json = JsonConvert.DeserializeObject(Convert.ToString(json));
            #endregion

            #region 验证一下传过来的是什么鬼东西
            if ((string)json.LoginAccount == "" || (string)json.LoginAccount == null)
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "请检查账号或密码" };
            }
            else if (!((string)json.LoginAccount).Contains('@') && !((string)json.LoginAccount).Contains('.'))
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "请检查账号或密码" };
            }
            if ((string)json.NickName == "" || (string)json.NickName == null)
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "请检查昵称" };
            }
            if ((string)json.Password == "" || (string)json.Password == null)
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "请检查账号或密码" };
            }
            #endregion

            var User = new UserEntity()
            {
                UserId = Guid.NewGuid().ToString(),
                Mail = (string)json.LoginAccount,
                NickName = (string)json.NickName,
                Password = (string)json.Password,
                CreatedAt = DateTime.Now
            };
            User = _IUserService.Register(User);
            if (User != null)
            {
                return new ResultEntity<ResponseToken> { ResultData = _JwtHelper.CreateToken(User) };
            }
            else
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "邮箱已注册" };
            }
            return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "信息错误" };
        }

        /// <summary>
        /// 发送验证码
        /// </summary>
        /// <param name="json">{"Mail":""}</param>
        /// <returns></returns>
        [HttpPost(Name = "SendVerificationCode")]
        [EnableRateLimiting("PasswordReset")]
        public async Task<ResultEntity<bool>> SendVerificationCodeAsync([FromBody] dynamic json)
        {
            var Mail = string.Empty;
            #region 记录访问
            json = JsonConvert.DeserializeObject(Convert.ToString(json));
            Mail = (string)json.Mail;
            await _IAPILogService.WriteLogAsync($"{GetType().Name}/SendVerificationCodeAsync", Mail, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            #endregion
            if (!string.IsNullOrWhiteSpace(Mail) && Mail.Length <= 320) Mail = _IUserService.GetCanonicalLoginAccount(Mail);
            var resultMsg = await _IMailService.SendVerificationCodeAsync(Mail, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            if (resultMsg == string.Empty)
            {
                return new ResultEntity<bool> { ResultData = true, ResultMsg = resultMsg };
            }
            else
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = resultMsg };
            }
        }

        /// <summary>
        /// 验证验证码，修改密码
        /// </summary>
        /// <param name="json">{"Mail":"","VerificationCode":"","Password":""}</param>
        /// <returns></returns>
        [HttpPost(Name = "VerifyEmailCodeAndChangePassWord")]
        [EnableRateLimiting("PasswordReset")]
        public async Task<ResultEntity<bool>> VerifyEmailCodeAndChangePassWordAsync([FromBody] dynamic json)
        {
            var Mail = string.Empty;
            var VerificationCode = string.Empty;
            var Password = string.Empty;
            #region 记录访问
            json = JsonConvert.DeserializeObject(Convert.ToString(json));
            Mail = (string)json.Mail;
            VerificationCode = (string)json.VerificationCode;
            Password = (string)json.Password;
            await _IAPILogService.WriteLogAsync($"{GetType().Name}/VerifyEmailCodeAndChangePassWordAsync", Mail, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            #endregion
            #region 验证
            if (string.IsNullOrWhiteSpace(Mail))
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = "缺少Mail" };
            }
            if (string.IsNullOrWhiteSpace(VerificationCode))
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = "缺少VerificationCode" };
            }
            if (string.IsNullOrWhiteSpace(Password))
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = "缺少Password" };
            }
            if (Mail.Length > 320)
            {
                return new ResultEntity<bool> { ResultData = false, ResultMsg = "邮箱无效" };
            }
            #endregion
            Mail = _IUserService.GetCanonicalLoginAccount(Mail);
            if (!await _IMailService.VerifyEmailCodeAsync(Mail, VerificationCode))
                return new ResultEntity<bool> { ResultData = false, ResultMsg = "验证码不正确" };
            if (!await _IUserService.UpdateUserPasswordAsync(Mail, Password))
                return new ResultEntity<bool> { ResultCode = 400, ResultData = false, ResultMsg = "修改密码失败" };
            return new ResultEntity<bool> { ResultData = true };
        }

        /// <summary>
        /// Token续签接口
        /// </summary>
        /// <param name="json">{"Token":"","RefreshToken":""}</param>
        /// <returns></returns>
        [HttpPost(Name = "RefreshToken")]
        [EnableRateLimiting("Concurrency")]
        public ResultEntity<ResponseToken> RefreshToken([FromBody] dynamic json)
        {
            #region 记录访问
            var token = (string)json.Token;
            string UserId = string.Empty;
            if (!string.IsNullOrWhiteSpace(token)) { UserId = _JwtHelper.GetTokenStr(token, "UserId"); }
            var refreshToken = (string)json.RefreshToken;
            _IAPILogService.WriteLogAsync("LoginController/RefreshToken", UserId, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            #endregion

            #region 验证参数
            if (string.IsNullOrWhiteSpace(token))
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "缺少Token" };
            }
            if (string.IsNullOrWhiteSpace(refreshToken))
            {
                return new ResultEntity<ResponseToken> { ResultCode = 400, ResultMsg = "缺少RefreshToken" };
            }
            #endregion

            try
            {
                // 调用 JwtHelper 的 Refresh 方法进行 Token 续签
                var newToken = _JwtHelper.Refresh(token, refreshToken, HttpContext);
                if (newToken != null)
                {
                    return new ResultEntity<ResponseToken> { ResultData = newToken, ResultMsg = "Token续签成功" };
                }
                else
                {
                    return new ResultEntity<ResponseToken> { ResultCode = 401, ResultMsg = "Token续签失败" };
                }
            }
            catch (Microsoft.IdentityModel.Tokens.SecurityTokenException)
            {
                return new ResultEntity<ResponseToken> { ResultCode = 401, ResultMsg = "Token续签失败" };
            }
            catch (ArgumentException)
            {
                return new ResultEntity<ResponseToken> { ResultCode = 401, ResultMsg = "Token续签失败" };
            }
        }

        /// <summary>
        /// 测试用的
        /// </summary>
        /// <returns></returns>
        [HttpPost(Name = "Test")]
        [Authorize]
        public string Test()
        {
            #region 记录访问
            //让我康康谁请求的
            var token = Request.Headers["Authorization"].FirstOrDefault()?.Replace("Bearer ", "");
            var UserId = _JwtHelper.GetTokenStr(token, "UserId");
            _IAPILogService.WriteLogAsync("LoginController/Test", UserId, _IHttpContextAccessor.HttpContext.Connection.RemoteIpAddress.ToString());
            #endregion
            var roleid = _JwtHelper.GetTokenStr(token, "UserRoleIDs");
            var role = _JwtHelper.GetTokenStr(token, "UserId");


            //string Get(string url, string content)
            //{
            //    try
            //    {
            //        using (HttpClient client = new HttpClient())
            //        {
            //            client.DefaultRequestHeaders.Accept.Add(new System.Net.Http.Headers.MediaTypeWithQualityHeaderValue("application/json")); // 设置响应数据的ContentType
            //            return client.GetStringAsync(url + content).Result;
            //        }
            //    }
            //    catch (Exception ex)
            //    {
            //        return null;
            //    }
            //}
            //var collection = HttpUtility.ParseQueryString(new Uri("https://api.bilibili.com/x/web-interface/view?bvid=BV1NJ411g7Ui").Query);
            //var bvid = collection["bvid"];

            //Get("https://api.bilibili.com/x/web-interface/view?bvid=BV1NJ411g7Ui", "");



            return null;
        }

        /// <summary>手动更新 Mintcat 安装包。</summary>
        [HttpPost(Name = "Mintcat")]
        [Authorize(Roles = "Developer")]
        public Task<ResultEntity<bool>> Mintcat([FromServices] MintcatUpdateService updateService, CancellationToken cancellationToken)
        {
            return updateService.UpdateAsync(cancellationToken);
        }
    }
}
