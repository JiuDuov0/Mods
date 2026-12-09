namespace ModsAPI.Services
{
    /// <summary>
    /// 定期检查 Mintcat 更新。
    /// </summary>
    public class MintcatUpdateWorker : BackgroundService
    {
        private static readonly TimeSpan UpdateInterval = TimeSpan.FromHours(4);
        private readonly MintcatUpdateService _updateService;
        private readonly ILogger<MintcatUpdateWorker> _logger;

        /// <summary>
        /// 创建后台更新任务。
        /// </summary>
        public MintcatUpdateWorker(MintcatUpdateService updateService, ILogger<MintcatUpdateWorker> logger)
        {
            _updateService = updateService;
            _logger = logger;
        }

        /// <summary>
        /// 启动时及之后每隔四小时检查一次更新。
        /// </summary>
        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(UpdateInterval);
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    var result = await _updateService.UpdateAsync(stoppingToken);
                    if (result.ResultData)
                    {
                        _logger.LogInformation("Mintcat 更新检查：{Message}", result.ResultMsg);
                    }
                    else
                    {
                        _logger.LogWarning("Mintcat 更新检查失败：{Message}", result.ResultMsg);
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "Mintcat 更新检查异常");
                }

                try
                {
                    if (!await timer.WaitForNextTickAsync(stoppingToken)) break;
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
            }
        }
    }
}
