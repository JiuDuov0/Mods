using Redis.Interface;
using Service.Interface;
using System.Security.Cryptography;
using System.Text;

namespace Service.Realization
{
    public class LoginGuardService : ILoginGuardService
    {
        private readonly IRedisManageService _redis;

        public LoginGuardService(IRedisManageService redis) => _redis = redis;

        private static string Key(string account) => "LoginAttempts:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(account.Trim().ToUpperInvariant())));

        public (long Count, string Marker) BeginAttempt(string account)
        {
            var marker = Guid.NewGuid().ToString("N");
            var count = _redis.Evaluate("local n = redis.call('HINCRBY', KEYS[1], 'count', 1); redis.call('HSET', KEYS[1], 'marker', ARGV[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 900) end; return n", new[] { Key(account) }, new[] { marker }, 2);
            return (count, marker);
        }

        public void CompleteSuccess(string account, (long Count, string Marker) attempt)
        {
            _redis.Evaluate("if redis.call('HGET', KEYS[1], 'marker') == ARGV[1] then return redis.call('DEL', KEYS[1]) end; return 0", new[] { Key(account) }, new[] { attempt.Marker }, 2);
        }
    }
}
