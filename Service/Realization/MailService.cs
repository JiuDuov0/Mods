using EF.Interface;
using MailKit.Net.Smtp;
using MimeKit;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Redis.Interface;
using Service.Interface;
using System;
using System.Threading.Tasks;
using System.Security.Cryptography;
using System.Text;

namespace Service.Realization
{
    public class MailService : IMailService
    {
        private readonly IConfiguration _configuration;
        private readonly IRedisManageService _redisService;
        private readonly ICreateDBContextService _IDbContextServices;

        public MailService(IConfiguration configuration, IRedisManageService redisService, ICreateDBContextService iDbContextServices)
        {
            _configuration = configuration;
            _redisService = redisService;
            _IDbContextServices = iDbContextServices;
        }

        public async Task<string> SendVerificationCodeAsync(string recipientEmail, string IP)
        {
            if (string.IsNullOrWhiteSpace(recipientEmail) || recipientEmail.Length > 320) return "邮箱无效";
            var verificationCode = GenerateRandomCode();

            // 检查用户中是否有此邮箱
            var user = await _IDbContextServices.CreateContext(EF.ReadOrWriteEnum.Read).UserEntity.FirstOrDefaultAsync(x => x.Mail == recipientEmail);
            if (user == null)
            {
                return "未找到该用户。";
            }

            // 从配置文件中读取 Smtp 配置
            var smtpConfigs = _configuration.GetSection("Smtp").Get<SmtpConfig[]>();
            if (smtpConfigs == null || smtpConfigs.Length == 0)
            {
                return "未找到任何 SMTP 配置信息";
            }

            // 随机选择一个 SMTP 配置
            var keys = VerificationKeys(recipientEmail);
            var digest = CodeDigest(recipientEmail, verificationCode) + ":" + Guid.NewGuid().ToString("N");
            var reserved = await _redisService.EvaluateAsync("if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end; redis.call('SET', KEYS[1], '1', 'EX', 60); redis.call('SET', KEYS[2], ARGV[1], 'EX', 600); redis.call('DEL', KEYS[3]); return 1", keys, new[] { digest }, 2);
            if (reserved == 0) return "验证码发送过于频繁，请稍后再试。";

            var random = new Random();
            var selectedConfig = smtpConfigs[random.Next(smtpConfigs.Length)];

            // 使用 MailKit 发送邮件
            var message = new MimeMessage();
            message.From.Add(new MailboxAddress("ModCat", selectedConfig.SenderEmail));
            message.To.Add(new MailboxAddress("", recipientEmail));
            message.Subject = "邮箱验证码";
            message.Body = new TextPart("plain")
            {
                Text = $"您的验证码是：{verificationCode}，请在10分钟内使用。"
            };

            using (var client = new SmtpClient())
            {
                try
                {
                    await client.ConnectAsync(selectedConfig.Server, selectedConfig.SmtpPort, MailKit.Security.SecureSocketOptions.SslOnConnect);
                    await client.AuthenticateAsync(selectedConfig.SenderEmail, selectedConfig.SenderPassword);
                    await client.SendAsync(message);
                    await client.DisconnectAsync(true);
                }
                catch (SmtpCommandException ex)
                {
                    await ReleaseCodeAsync(keys, digest);
                    return $"SMTP 命令错误: {ex.Message} (Code: {ex.StatusCode})";
                }
                catch (SmtpProtocolException ex)
                {
                    await ReleaseCodeAsync(keys, digest);
                    return $"SMTP 协议错误: {ex.Message}";
                }
                catch (IOException ex)
                {
                    await ReleaseCodeAsync(keys, digest);
                    return $"IO 错误: {ex.Message}";
                }
                catch (Exception ex)
                {
                    await ReleaseCodeAsync(keys, digest);
                    return $"未知错误: {ex.Message}";
                }
            }

            return string.Empty;
        }

        private Task<long> ReleaseCodeAsync(string[] keys, string digest)
        {
            return _redisService.EvaluateAsync("if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[1], KEYS[2], KEYS[3]); return 1 end; return 0", keys, new[] { digest }, 2);
        }

        public async Task<bool> VerifyEmailCodeAsync(string recipientEmail, string verificationCode)
        {
            if (string.IsNullOrWhiteSpace(recipientEmail) || recipientEmail.Length > 320 || verificationCode == null || verificationCode.Length != 6 || !verificationCode.All(c => c >= '0' && c <= '9')) return false;
            var keys = VerificationKeys(recipientEmail);
            var result = await _redisService.EvaluateAsync("local code = redis.call('GET', KEYS[2]); if not code then return 0 end; local n = redis.call('INCR', KEYS[3]); if n == 1 then redis.call('PEXPIRE', KEYS[3], math.max(1, redis.call('PTTL', KEYS[2]))) end; if string.sub(code, 1, 64) == ARGV[1] then redis.call('DEL', KEYS[2], KEYS[3]); return 1 end; if n >= 5 then redis.call('DEL', KEYS[2], KEYS[3]) end; return 0", keys, new[] { CodeDigest(recipientEmail, verificationCode) }, 2);
            return result == 1;
        }

        private static string[] VerificationKeys(string email)
        {
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(email.Trim().ToUpperInvariant())));
            return new[] { "MailCode:Cooldown:" + hash, "MailCode:Code:" + hash, "MailCode:Attempts:" + hash };
        }

        private string CodeDigest(string email, string code)
        {
            var key = Encoding.UTF8.GetBytes(_configuration["JwtSettings:SecrentKey"] ?? throw new InvalidOperationException("JWT key missing"));
            return Convert.ToHexString(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(email.Trim().ToUpperInvariant() + ":" + code)));
        }

        private static string GenerateRandomCode() => RandomNumberGenerator.GetInt32(100000, 1000000).ToString();

        private class SmtpConfig
        {
            public string Server { get; set; }
            public string SenderEmail { get; set; }
            public int SmtpPort { get; set; }
            public string SenderPassword { get; set; }
        }

    }
}
