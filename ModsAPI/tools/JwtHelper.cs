using Entity.Role;
using Entity.User;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Redis.Interface;
using Service.Interface;
using Newtonsoft.Json;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;

namespace ModsAPI.tools
{
    public class JwtHelper
    {
        private readonly IOptionsSnapshot<JwtSettings> _jwtSettings;
        private readonly IRedisManageService _RedisManage;
        private readonly IHttpContextAccessor _httpContextAccessor;
        private readonly IUserService _users;


        public JwtHelper(IOptionsSnapshot<JwtSettings> jwtSettings, IRedisManageService redisManage, IHttpContextAccessor httpContextAccessor, IUserService users)
        {
            _jwtSettings = jwtSettings;
            _RedisManage = redisManage;
            _httpContextAccessor = httpContextAccessor;
            _users = users;
        }

        /// <summary>
        /// 颁发Token
        /// </summary>
        /// <returns></returns>
        public ResponseToken CreateToken(UserEntity userInfo)
        {
            var result = BuildToken(userInfo);
            _RedisManage.Evaluate("redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3]); redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[4]); return 1", new[] { $"Token:{userInfo.UserId}", $"RefreshToken:{userInfo.UserId}" }, new[] { JsonConvert.SerializeObject(result.Token), JsonConvert.SerializeObject(result.Refresh_Token), _jwtSettings.Value.Expirces.ToString(), _jwtSettings.Value.RefreshTokenExpirces.ToString() });
            return result;
        }

        private ResponseToken BuildToken(UserEntity userInfo)
        {
            var claims = new List<Claim>
            {
                new Claim("UserId", userInfo.UserId),
                new Claim("UserRoleIDs", string.Join(",",userInfo.UserRoleID)),
                new Claim("NickName",userInfo.NickName),
                new Claim("Days","1"),
                new Claim("SecurityStamp", userInfo.SecurityStamp ?? "legacy"),
            };
            var roleslist = new RoleEntity().GetRoleList();
            var rolenames = string.Empty;
            foreach (var item in userInfo.UserRoleID)
            {
                var rolename = roleslist.Find(x => x.Id == item);
                if (rolename == null) continue;
                rolenames += rolename.RoleName;
                if (rolename != null) claims.Add(new Claim(ClaimTypes.Role, rolename.RoleName));
            }

            string key = _jwtSettings.Value.SecrentKey;
            byte[] secBytes = Encoding.UTF8.GetBytes(key);
            var secKey = new SymmetricSecurityKey(secBytes);

            var tokenDescriptor = new JwtSecurityToken(
                claims: claims,
                notBefore: DateTime.Now,
                expires: DateTime.Now.AddSeconds(_jwtSettings.Value.Expirces),
                issuer: _jwtSettings.Value.Issuer,
                audience: _jwtSettings.Value.Audience,
                signingCredentials: new SigningCredentials(secKey, SecurityAlgorithms.HmacSha256Signature)
                );


            string token = new JwtSecurityTokenHandler().WriteToken(tokenDescriptor);
            string refreshToken = CreateRefreshToken();

            return new ResponseToken() { Token = token, Refresh_Token = refreshToken, NickName = userInfo.NickName, Role = rolenames, HeadPic = userInfo.HeadPic };
        }

        /// <summary>
        /// 生成存活时间最大的token
        /// </summary>
        /// <param name="userInfo"></param>
        /// <returns></returns>
        public ResponseToken CreateYearsToken(UserEntity userInfo)
        {
            var claims = new List<Claim>
            {
                new Claim("UserId", userInfo.UserId),
                new Claim("UserRoleIDs", string.Join(",",userInfo.UserRoleID)),
                new Claim("NickName",userInfo.NickName),
                new Claim("Days","29200"),
                new Claim("SecurityStamp", userInfo.SecurityStamp ?? "legacy"),
            };
            var roleslist = new RoleEntity().GetRoleList();
            foreach (var item in userInfo.UserRoleID)
            {
                var rolename = roleslist.Find(x => x.Id == item);
                if (rolename != null) claims.Add(new Claim(ClaimTypes.Role, rolename.RoleName));
            }

            string key = _jwtSettings.Value.SecrentKey;
            byte[] secBytes = Encoding.UTF8.GetBytes(key);
            var secKey = new SymmetricSecurityKey(secBytes);

            var tokenDescriptor = new JwtSecurityToken(
                claims: claims,
                notBefore: DateTime.Now,
                expires: DateTime.Now.AddYears(80),
                issuer: _jwtSettings.Value.Issuer,
                audience: _jwtSettings.Value.Audience,
                signingCredentials: new SigningCredentials(secKey, SecurityAlgorithms.HmacSha256Signature)
                );


            return new ResponseToken() { Token = new JwtSecurityTokenHandler().WriteToken(tokenDescriptor) };
        }

        /// <summary>
        /// 生成refresh_Token
        /// </summary>
        /// <returns></returns>
        public string CreateRefreshToken()
        {
            var refresh = new byte[32];
            using (var number = RandomNumberGenerator.Create())
            {
                number.GetBytes(refresh);
                return Convert.ToBase64String(refresh);
            }
        }

        /// <summary>
        /// 
        /// </summary>
        /// <param name="Token"></param>
        /// <param name="refresh_Token"></param>
        /// <param name="httpContext"></param>
        /// <returns></returns>
        /// <exception cref="SecurityTokenException"></exception>
        public ResponseToken? Refresh(string token, string refresh_Token, HttpContext httpContext)
        {
            if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(refresh_Token))
            {
                return null;
            }

            token = token.Replace("Bearer ", string.Empty, StringComparison.OrdinalIgnoreCase).Trim();

            if (token.Split('.').Length == 5)
            {
                RecordIp(_httpContextAccessor.HttpContext);
                return null;
            }

            string key = _jwtSettings.Value.SecrentKey;
            byte[] secBytes = Encoding.UTF8.GetBytes(key);
            var secKey = new SymmetricSecurityKey(secBytes);

            var tokenHandler = new JwtSecurityTokenHandler();
            SecurityToken validatedToken;

            var principal = tokenHandler.ValidateToken(token, new TokenValidationParameters()
            {
                ValidateIssuerSigningKey = true,
                IssuerSigningKey = secKey,
                ValidateIssuer = true,
                ValidIssuer = _jwtSettings.Value.Issuer,
                ValidateAudience = true,
                ValidAudience = _jwtSettings.Value.Audience,
                ValidateLifetime = false
            }, out validatedToken);

            if (validatedToken is not JwtSecurityToken jwtToken ||
                !jwtToken.Header.Alg.Equals(SecurityAlgorithms.HmacSha256Signature, StringComparison.InvariantCultureIgnoreCase))
            {
                return null;
            }

            var userId = principal.FindFirst("UserId")?.Value;
            if (string.IsNullOrWhiteSpace(userId)) return null;
            var user = _users.GetAuthenticationUser(userId);
            if (user == null || !MatchesStamp(user, principal.FindFirst("SecurityStamp")?.Value)) return null;

            var result = BuildToken(user);
            var rotated = _RedisManage.Evaluate("if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4]); redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[5]); return 1", new[] { $"Token:{userId}", $"RefreshToken:{userId}" }, new[] { JsonConvert.SerializeObject(refresh_Token), JsonConvert.SerializeObject(result.Token), JsonConvert.SerializeObject(result.Refresh_Token), _jwtSettings.Value.Expirces.ToString(), _jwtSettings.Value.RefreshTokenExpirces.ToString() });
            return rotated == 1 ? result : null;
        }

        public bool ValidateSession(string? userId, string? stamp)
        {
            if (string.IsNullOrWhiteSpace(userId)) return false;
            var user = _users.GetAuthenticationUser(userId);
            return user != null && MatchesStamp(user, stamp);
        }

        private static bool MatchesStamp(UserEntity user, string? stamp)
        {
            return user.SecurityStamp == null ? stamp == null || stamp == "legacy" : stamp == user.SecurityStamp;
        }

        /// <summary>
        /// 解析token返回字符串
        /// </summary>
        /// <param name="Token"></param>
        /// <param name="type"></param>
        /// <returns></returns>
        public string? GetTokenStr(string token, string type)
        {
            if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(type))
            {
                return null;
            }

            token = token.Replace("Bearer ", string.Empty, StringComparison.OrdinalIgnoreCase).Trim();

            if (token.Split('.').Length == 5)
            {
                RecordIp(_httpContextAccessor.HttpContext);
                return null;
            }

            try
            {
                string key = _jwtSettings.Value.SecrentKey;
                byte[] secBytes = Encoding.UTF8.GetBytes(key);
                var secKey = new SymmetricSecurityKey(secBytes);

                var tokenHandler = new JwtSecurityTokenHandler();
                var principal = tokenHandler.ValidateToken(token, new TokenValidationParameters
                {
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = secKey,
                    ValidateIssuer = true,
                    ValidIssuer = _jwtSettings.Value.Issuer,
                    ValidateAudience = true,
                    ValidAudience = _jwtSettings.Value.Audience,
                    ValidateLifetime = false,
                    ClockSkew = TimeSpan.Zero
                }, out var validatedToken);

                if (validatedToken is not JwtSecurityToken jwtToken)
                {
                    return null;
                }

                return jwtToken.Claims.FirstOrDefault(x => x.Type == type)?.Value;
            }
            catch
            {
                return null;
            }
        }

        /// <summary>
        /// 
        /// </summary>
        /// <param name="userId"></param>
        /// <param name="httpContext"></param>
        private void RecordIp(HttpContext? httpContext)
        {
            var ip = httpContext?.Connection.RemoteIpAddress?.ToString();
            if (string.IsNullOrWhiteSpace(ip))
            {
                return;
            }

            _RedisManage.Set($"BlockIp:{ip}", "1", TimeSpan.FromDays(30), 14);
        }
    }
    /// <summary>
    /// JWT 配置信息
    /// </summary>
    public class JwtSettings
    {
        /// <summary>
        /// 颁发者
        /// </summary>
        public string Issuer { get; set; }

        /// <summary>
        /// 使用者
        /// </summary>
        public string Audience { get; set; }

        /// <summary>
        /// 私钥
        /// </summary>
        public string SecrentKey { get; set; }

        /// <summary>
        /// Token过期时间 单位秒
        /// </summary>
        public int Expirces { get; set; }

        /// <summary>
        /// Refresh_Token过期时间 单位秒
        /// </summary>
        public int RefreshTokenExpirces { get; set; }
    }
    /// <summary>
    /// Token的返回实体
    /// </summary>
    public class ResponseToken
    {

        /// <summary>
        /// JWT Token
        /// </summary>
        public string Token { get; set; }

        /// <summary>
        /// 用于刷新token的刷新令牌
        /// </summary>
        public string Refresh_Token { get; set; }

        /// <summary>
        /// 昵称
        /// </summary>
        public string NickName { get; set; }

        /// <summary>
        /// 角色
        /// </summary>
        public string? Role { get; set; }

        /// <summary>
        /// 头像url
        /// </summary>
        public string? HeadPic { get; set; }
    }
}

