using EF;
using EF.Interface;
using Entity.Approve;
using Entity.File;
using Entity.Mod;
using Entity.User;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Hybrid;
using Microsoft.Extensions.Configuration;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Redis.Interface;
using Service.Interface;
using System.Diagnostics;
using System.Net.Http;
using System.Threading;
using System.Xml.Linq;
using ViewEntity.Mod;

namespace Service.Realization
{
    public class ModService : IModService
    {
        private readonly ICreateDBContextService _IDbContextServices;
        private readonly IRedisManageService _IRedisManageService;
        private readonly HybridCache _hybridCache;
        private readonly IConfiguration _configuration; // 新增

        public ModService(ICreateDBContextService iDbContextServices, IRedisManageService redisManageService, IConfiguration configuration, HybridCache hybridCache)
        {
            _IDbContextServices = iDbContextServices;
            _IRedisManageService = redisManageService;
            _configuration = configuration;
            _hybridCache = hybridCache;
        }

        public async Task<List<ModListViewEntity>> ModListPageAsync(object input, string? UserId, CancellationToken cancellationToken = default)
        {
            dynamic json = input;
            // 解析输入（容错 dynamic）
            int skip = SafeToInt(json?.Skip);
            int take = SafeToInt(json?.Take);
            if (skip < 0) skip = 0;
            if (take <= 0) take = 10;
            string gameId = (string?)json?.GameId ?? string.Empty;
            string search = (string?)json?.Search ?? string.Empty;
            var types = ExtractTypes(json?.Types);

            bool canUseRedis = string.IsNullOrWhiteSpace(search)
                               && types.Count == 0
                               && take <= 1000 && skip <= 1000 - take
                               && !string.IsNullOrWhiteSpace(gameId);

            if (canUseRedis)
            {
                var cachedBase = await _hybridCache.GetOrCreateAsync(
                    $"ModListPage:v1:{gameId}",
                    token => BuildModListCacheAsync(gameId, token),
                    new HybridCacheEntryOptions { Expiration = TimeSpan.FromMinutes(10), LocalCacheExpiration = TimeSpan.FromSeconds(120) },
                    cancellationToken: cancellationToken);
                var cachedUserSubs = !string.IsNullOrWhiteSpace(UserId)
                    ? await _IRedisManageService.GetAsync<List<UserModSubscribeEntity>>($"SetUserModSubscribe:{UserId}", 1)
                    : null;
                if (!string.IsNullOrWhiteSpace(UserId) && cachedUserSubs == null)
                {
                    var modIds = cachedBase.Skip(skip).Take(take).Select(m => m.ModId).Where(id => id != null).ToList();
                    await using var ctx = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);
                    cachedUserSubs = await ctx.UserModSubscribeEntity
                        .Where(s => s.UserId == UserId && modIds.Contains(s.ModId))
                        .ToListAsync(cancellationToken);
                }
                return SliceFromRedis(cachedBase, skip, take, UserId, cachedUserSubs);
            }

            // 走数据库查询
            return QueryFromEF(gameId, skip, take, types, search, UserId ?? string.Empty);
        }

        #region 内部方法

        private List<ModListViewEntity> QueryFromEF(string gameId, int skip, int take, List<string> types, string search, string userId)
        {
            var ctx = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);

            IQueryable<ModEntity> query = ctx.ModEntity
                .Where(m => !m.SoftDeleted && m.GameId == gameId)
                .Where(m =>
                    m.ModVersionEntities.Any(v => v.ApproveModVersionEntity.Status == "20") ||
                    m.ModVersionEntities.Any(v => v.Status == "20"));

            if (!string.IsNullOrWhiteSpace(search))
            {
                query = query.Where(m => m.Name.Contains(search));
            }

            // AND 语义：每个类型都必须存在
            if (types.Count > 0)
            {
                foreach (var t in types)
                {
                    query = query.Where(m => m.ModTypeEntities.Any(mt => mt.TypesId == t));
                }
            }

            // 投影：避免过度 Include 导致笛卡尔乘积
            var projected = query
                .OrderByDescending(m => m.DownloadCount)
                .ThenBy(m => m.CreatedAt)
                .Skip(skip)
                .Take(take)
                .Select(m => new
                {
                    m.ModId,
                    m.Name,
                    m.PicUrl,
                    m.DownloadCount,
                    Types = m.ModTypeEntities.Select(mt => new { mt.TypesId, TypeName = mt.Types.TypeName }),
                    Avg = m.ModPointEntities.Any(p => p.Point.HasValue)
                        ? Math.Round(m.ModPointEntities.Where(p => p.Point.HasValue).Average(p => p.Point!.Value), 2)
                        : (double?)null,
                    IsSub = !string.IsNullOrWhiteSpace(userId) &&
                            m.UserModSubscribeEntities.Any(s => s.UserId == userId),
                    Creator = new
                    {
                        UserId = m.CreatorEntity != null ? m.CreatorEntity.UserId : null,
                        NickName = m.CreatorEntity != null ? m.CreatorEntity.NickName : null,
                        HeadPic = m.CreatorEntity != null ? m.CreatorEntity.HeadPic : null
                    }
                })
                .ToList();

            var list = new List<ModListViewEntity>(projected.Count);
            foreach (var m in projected)
            {
                list.Add(new ModListViewEntity
                {
                    ModId = m.ModId,
                    Name = m.Name,
                    PicUrl = m.PicUrl,
                    ModTypeEntities = m.Types.Select(t => new ModTypesListViewEntity
                    {
                        TypesId = t.TypesId,
                        TypeName = t.TypeName
                    }).ToList(),
                    IsMySubscribe = m.IsSub,
                    AVGPoint = m.Avg,
                    DownloadCount = m.DownloadCount,
                    CreatorUserId = m.Creator?.UserId,
                    CreatorNickName = m.Creator?.NickName,
                    CreatorHeadPic = m.Creator?.HeadPic
                });
            }
            return list;
        }

        private List<ModListViewEntity> SliceFromRedis(List<ModListViewEntity> cached, int skip, int take, string? userId, List<UserModSubscribeEntity>? subs)
        {
            var slice = cached.Skip(skip).Take(take).Select(m => new ModListViewEntity
            {
                ModId = m.ModId,
                Name = m.Name,
                PicUrl = m.PicUrl,
                ModTypeEntities = m.ModTypeEntities,
                IsMySubscribe = false,
                AVGPoint = m.AVGPoint,
                DownloadCount = m.DownloadCount,
                CreatorUserId = m.CreatorUserId,
                CreatorNickName = m.CreatorNickName,
                CreatorHeadPic = m.CreatorHeadPic
            }).ToList();
            if (string.IsNullOrWhiteSpace(userId) || slice.Count == 0)
                return slice;

            HashSet<string>? subSet = subs != null
                ? new HashSet<string>(subs.Where(s => !string.IsNullOrWhiteSpace(s.ModId)).Select(s => s.ModId!))
                : null;

            if (subSet != null)
            {
                foreach (var m in slice)
                {
                    if (m.ModId != null && subSet.Contains(m.ModId))
                        m.IsMySubscribe = true;
                }
            }
            else
            {
                // 若订阅缓存不存在，避免错误标记，保持默认 false/null
            }

            return slice;
        }

        private async ValueTask<List<ModListViewEntity>> BuildModListCacheAsync(string gameId, CancellationToken cancellationToken)
        {
            await using var ctx = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);

            var baseQuery = ctx.ModEntity
                .Where(m => !m.SoftDeleted && m.GameId == gameId)
                .Where(m =>
                    m.ModVersionEntities.Any(v => v.ApproveModVersionEntity.Status == "20") ||
                    m.ModVersionEntities.Any(v => v.Status == "20"))
                .OrderByDescending(m => m.DownloadCount)
                .ThenBy(m => m.CreatedAt)
                .Take(1000)
                .Select(m => new
                {
                    m.ModId,
                    m.Name,
                    m.PicUrl,
                    m.DownloadCount,
                    Types = m.ModTypeEntities.Select(mt => new { mt.TypesId, TypeName = mt.Types.TypeName }),
                    Avg = m.ModPointEntities.Any(p => p.Point.HasValue)
                        ? Math.Round(m.ModPointEntities.Where(p => p.Point.HasValue).Average(p => p.Point!.Value), 2)
                        : (double?)null,
                    Creator = new
                    {
                        UserId = m.CreatorEntity != null ? m.CreatorEntity.UserId : null,
                        NickName = m.CreatorEntity != null ? m.CreatorEntity.NickName : null,
                        HeadPic = m.CreatorEntity != null ? m.CreatorEntity.HeadPic : null
                    }
                });

            var raw = await baseQuery.ToListAsync(cancellationToken);
            var list = new List<ModListViewEntity>(raw.Count);
            foreach (var m in raw)
            {
                list.Add(new ModListViewEntity
                {
                    ModId = m.ModId,
                    Name = m.Name,
                    PicUrl = m.PicUrl,
                    ModTypeEntities = m.Types.Select(t => new ModTypesListViewEntity
                    {
                        TypesId = t.TypesId,
                        TypeName = t.TypeName
                    }).ToList(),
                    // 缓存不存订阅状态（与用户相关），仅保留平均分、下载数及作者信息
                    AVGPoint = m.Avg,
                    DownloadCount = m.DownloadCount,
                    CreatorUserId = m.Creator?.UserId,
                    CreatorNickName = m.Creator?.NickName,
                    CreatorHeadPic = m.Creator?.HeadPic
                });
            }

            return list;
        }

        private static List<string> ExtractTypes(dynamic? dyn)
        {
            try
            {
                if (dyn == null) return new List<string>();
                if (dyn is JArray ja)
                {
                    return ja.ToObject<List<string>>()!
                             .Where(x => !string.IsNullOrWhiteSpace(x))
                             .Distinct()
                             .ToList();
                }
                return new List<string>();
            }
            catch
            {
                return new List<string>();
            }
        }

        private static int SafeToInt(object? v)
        {
            if (v == null) return 0;
            try
            {
                if (v is int i) return i;
                if (v is long l) return (int)l;
                if (v is string s && int.TryParse(s, out var r)) return r;
                return Convert.ToInt32(v);
            }
            catch { return 0; }
        }

        #endregion

        private async Task<List<UserModSubscribeEntity>> SetUserModSubscribeToRedisAsync(string UserId)
        {
            var list = await _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).UserModSubscribeEntity.Where(x => x.UserId == UserId).ToListAsync();
            if (string.IsNullOrWhiteSpace(UserId))
            {
                return list;
            }
            await _IRedisManageService.SetAsync($"SetUserModSubscribe:{UserId}", list, new TimeSpan(0, 2, 0), 1);
            return list;
        }


        public void ApproveModVersion(string modVersionId, string approverUserId, string status, string comments)
        {
            var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var approval = new ApproveModVersionEntity
            {
                ApproveModVersionId = Guid.NewGuid().ToString(),
                VersionId = modVersionId,
                UserId = approverUserId,
                ApprovedAt = DateTime.Now,
                Status = status,
                Comments = comments
            };
            context.ApproveModEntity.Add(approval);
            context.SaveChanges();
        }
        public async Task ApproveModVersionAsync(string modVersionId, string approverUserId, string status, string comments)
        {
            var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var entity = await context.ApproveModEntity.FirstOrDefaultAsync(x => x.VersionId == modVersionId);
            if (entity != null)
            {
                entity.UserId = approverUserId;
                entity.ApprovedAt = DateTime.Now;
                entity.Status = status;
                entity.Comments = comments;
                context.ApproveModEntity.Update(entity);
            }
            await context.SaveChangesAsync();
        }

        public bool AddModAndModVersion(ModEntity modEntity, ModVersionEntity modVersionEntity, List<ModTypeEntity>? list, List<ModDependenceEntity>? ModDependenceEntities)
        {
            var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var strategy = context.Database.CreateExecutionStrategy();

            try
            {
                return strategy.Execute(() =>
                {
                    using var transaction = context.Database.BeginTransaction();
                    try
                    {
                        // 先在同一 Context 中读取 Types（避免跨 context 导致不一致或事务问题）
                        var insertlist = new List<ModTypeEntity>();
                        if (list != null && list.Count > 0)
                        {
                            var all = context.TypesEntity.ToList();
                            for (int i = 0; i < list.Count; i++)
                            {
                                var entity = all.FirstOrDefault(x => x.TypesId == list[i].TypesId);
                                if (entity != null)
                                {
                                    insertlist.Add(new ModTypeEntity { ModTypeId = Guid.NewGuid().ToString(), ModId = modEntity.ModId, TypesId = entity.TypesId });
                                }
                            }
                        }

                        context.ModEntity.Add(modEntity);
                        context.ModVersionEntity.Add(modVersionEntity);

                        if (insertlist.Count > 0)
                        {
                            context.ModTypeEntity.AddRange(insertlist);
                        }

                        if (ModDependenceEntities != null && ModDependenceEntities.Count > 0)
                        {
                            context.ModDependenceEntity.AddRange(ModDependenceEntities);
                        }

                        context.SaveChanges();
                        transaction.Commit();
                        return true;
                    }
                    catch
                    {
                        try { transaction.Rollback(); } catch { /* ignore rollback errors */ }
                        return false;
                    }
                });
            }
            finally
            {
                // 如果 CreateContext 返回需要释放的对象，建议在 CreateContext 内部或外部统一管理生命周期；
                // 此处不显式 Dispose，以保持与现有代码一致，如果需要请修改 CreateContext 的使用方式以确保 Dispose。
            }
        }

        public bool AddModVersion(ModVersionEntity modVersionEntity)
        {
            var Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            Context.Add(modVersionEntity);
            if (Context.SaveChanges() > 0)
            {
                return true;
            }
            else
            {
                return false;
            }
        }

        public ModVersionEntity GetByModVersionId(string modVersionId)
        {
            return _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModVersionEntity.FirstOrDefault(x => x.VersionId == modVersionId);
        }

        public bool AddModTypes(JArray array, string UserId)
        {
            if (array == null || array.Count == 0 || string.IsNullOrWhiteSpace(UserId))
                return false;

            using var temp = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var strategy = temp.Database.CreateExecutionStrategy();

            return strategy.Execute(() =>
            {
                using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
                using var transaction = context.Database.BeginTransaction(System.Data.IsolationLevel.Serializable);
                var items = new List<ModTypeEntity>();
                foreach (var token in array)
                {
                    if (token is not JObject item || item["ModId"]?.Type != JTokenType.String || item["TypesId"]?.Type != JTokenType.String)
                        return false;
                    var modId = item["ModId"]!.Value<string>();
                    var typesId = item["TypesId"]!.Value<string>();
                    if (string.IsNullOrWhiteSpace(modId) || string.IsNullOrWhiteSpace(typesId))
                        return false;
                    items.Add(new ModTypeEntity { ModTypeId = Guid.NewGuid().ToString(), ModId = modId, TypesId = typesId });
                }

                var modIds = items.Select(x => x.ModId).Distinct().ToList();
                var ownedCount = context.ModEntity.Count(x => modIds.Contains(x.ModId) && x.CreatorUserId == UserId);
                if (ownedCount != modIds.Count)
                    return false;

                context.ModTypeEntity.AddRange(items);
                context.SaveChanges();
                transaction.Commit();
                return true;
            });
        }

        public List<ApproveModVersionEntity> GetApproveModVersionPageList(int Skip, int Take, string Search)
        {
            IQueryable<ApproveModVersionEntity> Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ApproveModEntity.Include(x => x.ModVersion).ThenInclude(x => x.Mod).Where(x => x.Status == "0").Where(x => x.ModVersion.Mod.SoftDeleted == false);
            if (!string.IsNullOrWhiteSpace(Search))
            {
                Context = Context.Where(x => x.ModVersion.Mod.Name.Contains(Search));
            }
            return Context.OrderByDescending(x => x.CreatedAt).Take(Take).Skip(Skip).ToList();
        }

        public bool IsLoginUserMods(List<string> list, string UserId)
        {
            if (string.IsNullOrWhiteSpace(UserId) || list == null || list.Count == 0 || list.Any(string.IsNullOrWhiteSpace))
                return false;

            var modIds = list.Distinct().ToList();
            using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            return context.ModEntity.Count(x => modIds.Contains(x.ModId) && x.CreatorUserId == UserId) == modIds.Count;
        }

        public bool IsLoginUserMods(string VersionId, string UserId)
        {
            var entity = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModEntity.Include(x => x.ModVersionEntities).Where(x => x.ModVersionEntities.Any(y => y.VersionId == VersionId)).Where(x => x.CreatorUserId == UserId).FirstOrDefault();
            return entity == null;
        }

        public List<ModListViewEntity> GetMyCreateMod(string UserId, dynamic json)
        {
            int Skip = Convert.ToInt32(json.Skip);
            int Take = Convert.ToInt32(json.Take);
            var GameId = (string)json.GameId;
            var Types = ((JArray)json.Types).ToObject<List<string>>();//Newtonsoft.Json纯纯的勾失
            Types.RemoveAll(x => x == null || x == "");
            IQueryable<ModEntity> Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModEntity.Include(x => x.ModTypeEntities).ThenInclude(x => x.Types);
            #region 条件
            if (!string.IsNullOrWhiteSpace((string)json.Search))
            {
                string Search = json.Search;
                Context = Context.Where(x => x.Name.Contains(Search));
            }
            if (Types.Count > 0)
            {
                foreach (var item in Types)
                {
                    Context = Context.Where(x => x.ModTypeEntities.Any(y => y.TypesId == item));
                }
            }
            Context = Context.Where(x => x.CreatorUserId == UserId && x.GameId == GameId);
            #endregion
            var list = Context.OrderByDescending(x => x.DownloadCount).ThenBy(x => x.CreatedAt).Skip(Skip).Take(Take).ToList();

            var result = new List<ModListViewEntity>();
            foreach (var mod in list)
            {
                var typesList = new List<ModTypesListViewEntity>();
                if (mod.ModTypeEntities != null)
                {
                    foreach (var typeEntity in mod.ModTypeEntities)
                    {
                        if (typeEntity.Types != null)
                        {
                            typesList.Add(new ModTypesListViewEntity
                            {
                                TypesId = typeEntity.TypesId,
                                TypeName = typeEntity.Types.TypeName
                            });
                        }
                    }
                }
                result.Add(new ModListViewEntity
                {
                    ModId = mod.ModId,
                    Name = mod.Name,
                    PicUrl = mod.PicUrl,
                    ModTypeEntities = typesList,
                    DownloadCount = mod.DownloadCount,
                    CreatorUserId = mod.CreatorUserId,
                    CreatorNickName = mod.CreatorEntity?.NickName
                });
            }

            return result;
        }

        private async Task<List<ModEntity>> GetMyCreateModRedisAsync(string UserId)
        {
            var result = await _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModEntity.Include(x => x.ModTypeEntities).ThenInclude(x => x.Types).Where(x => x.CreatorUserId == UserId).OrderByDescending(x => x.DownloadCount).ThenBy(x => x.CreatedAt).ToListAsync();
            await _IRedisManageService.SetAsync("GetMyCreateMod" + UserId, result, new TimeSpan(2, 0, 0), 1);
            return result;
        }

        private async Task<List<ModEntity>> GetMyCreateModEFAsync()
        {
            throw new NotImplementedException();
        }

        public async Task<ModEntity> ModDetail(string UserId, string ModId)
        {
            if (string.IsNullOrWhiteSpace(ModId))
            {
                return null;
            }

            await using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);
            var cacheKey = $"ModDetail:{ModId}";

            ModEntity? entity = null;

            try
            {
                entity = await _IRedisManageService.GetAsync<ModEntity>(cacheKey, 1);
            }
            catch
            {
                entity = null;
            }

            if (entity == null)
            {
                entity = await QueryModDetailEntityAsync(context, ModId);
                if (entity == null)
                {
                    return null;
                }

                try
                {
                    await _IRedisManageService.SetAsync(cacheKey, entity, TimeSpan.FromMinutes(30), 1);
                }
                catch
                {
                }
            }

            var changedByModIo = await UpdateModDetailFrom_modio(entity.ModId, entity);
            if (changedByModIo)
            {
                entity = await QueryModDetailEntityAsync(context, ModId);
                if (entity == null)
                {
                    return null;
                }

                try
                {
                    await _IRedisManageService.SetAsync(cacheKey, entity, TimeSpan.FromMinutes(30), 1);
                }
                catch
                {
                }
            }

            var avg = await context.ModPointEntity
                .Where(x => x.ModId == ModId)
                .Select(x => (double?)x.Point)
                .AverageAsync();

            var isSubscribed = !string.IsNullOrWhiteSpace(UserId) &&
                await context.UserModSubscribeEntity
                    .AnyAsync(x => x.UserId == UserId && x.ModId == ModId);

            NormalizeModDetailEntity(entity, isSubscribed, avg);
            return entity;
        }

        private async Task<ModEntity> QueryModDetailEntityAsync(AllContext context, string modId)
        {
            return await context.ModEntity
                .IgnoreQueryFilters()
                .AsNoTracking()
                .AsSplitQuery()
                .Include(x => x.ModVersionEntities)
                .ThenInclude(x => x.ApproveModVersionEntity)
                .Include(x => x.ModTypeEntities)
                .ThenInclude(x => x.Types)
                .Include(x => x.CreatorEntity)
                .Include(x => x.ModDependenceEntities)
                .ThenInclude(x => x.DependenceModVersion)
                .ThenInclude(x => x.Mod)
                .Where(x => x.SoftDeleted == false)
                .Where(x => x.ModVersionEntities.Any(y => y.ApproveModVersionEntity.Status == "20"))
                .FirstOrDefaultAsync(x => x.ModId == modId);
        }

        private static void NormalizeModDetailEntity(ModEntity entity, bool isSubscribed, double? avg)
        {
            if (entity == null)
            {
                return;
            }

            if (entity.CreatorEntity != null)
            {
                entity.CreatorEntity = new UserEntity
                {
                    UserId = entity.CreatorEntity.UserId,
                    NickName = entity.CreatorEntity.NickName
                };
            }

            entity.IsMySubscribe = isSubscribed;

            entity.ModVersionEntities = (entity.ModVersionEntities ?? new List<ModVersionEntity>())
                .Where(x => x.ApproveModVersionEntity != null && x.ApproveModVersionEntity.Status == "20")
                .Where(x => !string.IsNullOrWhiteSpace(x.FilesId))
                .OrderByDescending(x => x.CreatedAt)
                .ToList();

            foreach (var modVersion in entity.ModVersionEntities)
            {
                if (modVersion.ApproveModVersionEntity != null)
                {
                    modVersion.ApproveModVersionEntity.User = null;
                    modVersion.ApproveModVersionEntity.Comments = null;
                    modVersion.ApproveModVersionEntity.ApprovedAt = null;
                }
            }

            if (avg.HasValue)
            {
                entity.AVGPoint = Math.Round(avg.Value, 2);
            }
        }

        public async Task<bool> UpdateModDetailFrom_modio(string ModId, ModEntity Mod)
        {
            if (Mod == null || string.IsNullOrWhiteSpace(Mod.ModIdmodio) || string.IsNullOrWhiteSpace(Mod.GameIdmodio))
                return false;

            var modioCacheKey = $"modioDetail:{ModId}";
            var existed = await _IRedisManageService.GetAsync<string>(modioCacheKey, 3);
            if (!string.IsNullOrWhiteSpace(existed))
            {
                return false;
            }

            try
            {
                var gameIdEscaped = Uri.EscapeDataString(Mod.GameIdmodio);
                var modIdEscaped = Uri.EscapeDataString(Mod.ModIdmodio);
                var url = $"https://mod.io/v1/games/@{gameIdEscaped}/mods/@{modIdEscaped}/files?_sort=-date_added&_limit=100";

                using var http = new HttpClient();
                http.DefaultRequestHeaders.Accept.Clear();
                http.DefaultRequestHeaders.Accept.Add(new System.Net.Http.Headers.MediaTypeWithQualityHeaderValue("application/json"));

                var token = _configuration["ModIo:Token"];
                if (!string.IsNullOrWhiteSpace(token))
                {
                    http.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
                }

                var resp = await http.GetAsync(url);
                if (!resp.IsSuccessStatusCode)
                {
                    return false;
                }

                var body = await resp.Content.ReadAsStringAsync();
                if (string.IsNullOrWhiteSpace(body))
                {
                    return false;
                }

                JToken parsed;
                try
                {
                    parsed = JToken.Parse(body);
                }
                catch
                {
                    return false;
                }

                JToken firstData = null;
                if (parsed is JObject obj && obj.TryGetValue("data", out var dataToken) && dataToken is JArray dataArr && dataArr.Count > 0)
                {
                    firstData = dataArr[0];
                }
                else if (parsed is JArray arr && arr.Count > 0)
                {
                    firstData = arr[0];
                }

                if (firstData == null)
                {
                    return false;
                }

                await _IRedisManageService.SetAsync(modioCacheKey, firstData.ToString(Newtonsoft.Json.Formatting.None), TimeSpan.FromDays(1), 3);

                string modioVersion = firstData.Type == JTokenType.Object ? (string)firstData["version"] : null;
                var currentVersion = Mod.ModVersionEntities?
                    .Where(v => !string.IsNullOrWhiteSpace(v.VersionNumber))
                    .OrderByDescending(v => v.CreatedAt)
                    .ThenByDescending(v => v.VersionNumber)
                    .FirstOrDefault()?.VersionNumber;

                if (string.IsNullOrWhiteSpace(modioVersion) || string.IsNullOrWhiteSpace(currentVersion) || string.Equals(modioVersion, currentVersion, StringComparison.Ordinal))
                {
                    return false;
                }

                var fullPath = await DownloadAndSaveFileFromJsonAsync(firstData.ToString(Newtonsoft.Json.Formatting.None));
                if (string.IsNullOrEmpty(fullPath))
                {
                    return false;
                }

                var fi = new System.IO.FileInfo(fullPath);
                var fileEntity = new FilesEntity
                {
                    FilesId = Path.GetFileNameWithoutExtension(fullPath),
                    FilesType = Path.GetExtension(fullPath),
                    FilesName = (string)firstData["filename"] ?? Path.GetFileName(fullPath),
                    Path = fullPath,
                    Size = fi.Length.ToString(),
                    CreatedAt = DateTime.Now
                };

                var modVersionEntity = new ModVersionEntity
                {
                    VersionId = Guid.NewGuid().ToString(),
                    ModId = Mod.ModId,
                    Description = (string)firstData["changelog"],
                    VersionNumber = modioVersion,
                    FilesId = fileEntity.FilesId,
                    Status = "20",
                    CreatedAt = DateTime.Now
                };

                var approveEntity = new ApproveModVersionEntity
                {
                    ApproveModVersionId = Guid.NewGuid().ToString(),
                    VersionId = modVersionEntity.VersionId,
                    UserId = "system",
                    ApprovedAt = DateTime.Now,
                    Status = "20",
                    Comments = "自动同步 mod.io 上的版本"
                };

                var db = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
                db.FilesEntity.Add(fileEntity);
                db.ModVersionEntity.Add(modVersionEntity);
                db.ApproveModEntity.Add(approveEntity);
                await db.SaveChangesAsync();

                _IRedisManageService.Remove($"ModDetail:{ModId}", 1);
                return true;
            }
            catch
            {
                return false;
            }
        }

        public async Task<ModEntity> ModDetailAllModVersion(string UserId, string ModId)
        {
            var Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);
            var avg = await Context.ModPointEntity.Where(x => x.ModId == ModId).AverageAsync(x => x.Point);
            var entity = await Context.ModEntity
                .IgnoreQueryFilters()
                .AsNoTracking()
                .Include(x => x.ModVersionEntities)
                .ThenInclude(x => x.ApproveModVersionEntity)
                .Include(x => x.ModTypeEntities)
                .ThenInclude(x => x.Types)
                .Include(x => x.CreatorEntity)
                .Include(x => x.ModDependenceEntities)
                .ThenInclude(x => x.DependenceModVersion)
                .ThenInclude(x => x.Mod)
                .Where(x => !x.SoftDeleted)
                .FirstOrDefaultAsync(x => x.ModId == ModId);

            var subscribe = await Context.UserModSubscribeEntity.FirstOrDefaultAsync(x => x.UserId == UserId && x.ModId == ModId);
            if (entity != null)
            {
                var user = new UserEntity() { UserId = entity.CreatorEntity.UserId, NickName = entity.CreatorEntity.NickName };
                entity.CreatorEntity = user;
                entity.IsMySubscribe = subscribe != null;
                entity.ModVersionEntities = entity.ModVersionEntities.Where(x => !string.IsNullOrWhiteSpace(x.FilesId)).OrderByDescending(x => x.CreatedAt).ToList();
                foreach (var modVersion in entity.ModVersionEntities)
                {
                    if (modVersion.ApproveModVersionEntity != null)
                    {
                        modVersion.ApproveModVersionEntity.User = null;
                        modVersion.ApproveModVersionEntity.Comments = null;
                        modVersion.ApproveModVersionEntity.ApprovedAt = null;
                    }
                }
            }

            if (avg != null)
            {
                entity.AVGPoint = Convert.ToDouble(((double)avg).ToString("0.00"));
            }
            return entity;
        }

        public ModEntity ModDetailUpd(string UserId, string ModId)
        {
            return _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModEntity
                .Include(x => x.ModTypeEntities)
                .ThenInclude(x => x.Types)
                .Include(x => x.ModDependenceEntities)
                .ThenInclude(x => x.DependenceModVersion)
                .ThenInclude(x => x.Mod)
                .FirstOrDefault(x => x.ModId == ModId && x.CreatorUserId == UserId);
        }

        public bool? UpdateModInfo(ModEntity entity, string UserId)
        {
            if (string.IsNullOrWhiteSpace(UserId) || string.IsNullOrWhiteSpace(entity.ModId))
                return null;

            // 用一个临时 DbContext 获取执行策略实例（随后在 delegate 内创建新的上下文以便重试时重建）
            using var temp = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var strategy = temp.Database.CreateExecutionStrategy();

            try
            {
                return strategy.Execute(() =>
                {
                    using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
                    using var transaction = context.Database.BeginTransaction(System.Data.IsolationLevel.Serializable);
                    try
                    {
                        var mod = context.ModEntity.FirstOrDefault(x => x.ModId == entity.ModId && x.CreatorUserId == UserId);
                        if (mod == null)
                        {
                            // 找不到返回 null（与原行为一致）
                            transaction.Rollback();
                            return (bool?)null;
                        }

                        var modtypes = context.ModTypeEntity.Where(x => x.ModId == entity.ModId).ToList();
                        var ModDependencelist = context.ModDependenceEntity.Where(x => x.ModId == entity.ModId).ToList();
                        var types = context.TypesEntity.ToList();

                        mod.Description = entity.Description;
                        mod.UpdatedAt = DateTime.Now;
                        mod.VideoUrl = entity.VideoUrl;
                        mod.PicUrl = entity.PicUrl;
                        mod.GameIdmodio = entity.GameIdmodio;
                        mod.ModIdmodio = entity.ModIdmodio;

                        var list = new List<ModTypeEntity>();
                        if (entity.ModTypeEntities != null)
                        {
                            foreach (var item in entity.ModTypeEntities)
                            {
                                var type = types.FirstOrDefault(x => x.TypesId == item.TypesId);
                                if (type != null)
                                {
                                    list.Add(new ModTypeEntity { ModTypeId = Guid.NewGuid().ToString(), ModId = entity.ModId, TypesId = item.TypesId });
                                }
                            }
                        }

                        context.Update(mod);
                        if (modtypes.Any())
                            context.RemoveRange(modtypes);

                        if (list.Any())
                            context.ModTypeEntity.AddRange(list);

                        if (ModDependencelist.Any())
                            context.RemoveRange(ModDependencelist);

                        if (entity.ModDependenceEntities != null && entity.ModDependenceEntities.Count > 0)
                        {
                            context.ModDependenceEntity.AddRange(entity.ModDependenceEntities.Select(item => new ModDependenceEntity
                            {
                                ModDependenceId = Guid.NewGuid().ToString(),
                                ModId = mod.ModId,
                                DependenceModVersionId = item.DependenceModVersionId,
                                ModIOURL = item.ModIOURL
                            }));
                        }

                        context.SaveChanges();
                        transaction.Commit();
                        return (bool?)true;
                    }
                    catch
                    {
                        try { transaction.Rollback(); } catch { }
                        // 抛出异常以便执行策略根据需要重试（外层 catch 会转换为 false 返回）
                        throw;
                    }
                });
            }
            catch
            {
                // 执行策略最终失败
                return false;
            }
        }

        public bool? DeleteMod(string ModId, string UserId)
        {
            using var temp = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var strategy = temp.Database.CreateExecutionStrategy();

            try
            {
                return strategy.Execute(() =>
                {
                    using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
                    using var transaction = context.Database.BeginTransaction();
                    try
                    {
                        var mod = context.ModEntity.FirstOrDefault(x => x.ModId == ModId && x.CreatorUserId == UserId);
                        if (mod == null)
                        {
                            transaction.Rollback();
                            return (bool?)null;
                        }

                        mod.SoftDeleted = true;
                        // todo 删除文件（保持原有注释）
                        context.Update(mod);
                        context.SaveChanges();
                        transaction.Commit();
                        return (bool?)true;
                    }
                    catch
                    {
                        try { transaction.Rollback(); } catch { }
                        throw;
                    }
                });
            }
            catch
            {
                // 执行策略最终失败
                return false;
            }
        }

        public bool AddModPoint(ModPointEntity entity)
        {
            var Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            Context.ModPointEntity.Add(entity);
            return Context.SaveChanges() > 0;
        }

        public ModPointEntity? UpdateModPointEntity(ModPointEntity entity, string UserId)
        {
            if (string.IsNullOrWhiteSpace(UserId) || string.IsNullOrWhiteSpace(entity.ModPointId) || string.IsNullOrWhiteSpace(entity.ModId))
                return null;

            using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var affected = context.ModPointEntity
                .Where(x => x.ModPointId == entity.ModPointId && x.ModId == entity.ModId && x.UserId == UserId)
                .ExecuteUpdate(setters => setters.SetProperty(x => x.Point, entity.Point));
            if (affected == 0)
                return null;

            entity.UserId = UserId;
            return entity;
        }

        public bool DeleteModPoint(string ModId, string UserId)
        {
            var Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var entity = Context.ModPointEntity.FirstOrDefault(x => x.ModId == ModId && x.UserId == UserId);
            if (entity == null)
            {
                return false;
            }
            Context.ModPointEntity.Remove(entity);
            return Context.SaveChanges() > 0;
        }

        public bool DeleteModPointById(string ModPointId, string UserId)
        {
            if (string.IsNullOrWhiteSpace(ModPointId) || string.IsNullOrWhiteSpace(UserId))
                return false;

            using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            return context.ModPointEntity
                .Where(x => x.ModPointId == ModPointId && x.UserId == UserId)
                .ExecuteDelete() > 0;
        }

        public ModPointEntity? GetModPointEntity(string ModId, string UserId)
        {
            return _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModPointEntity.FirstOrDefault(x => x.ModId == ModId && x.UserId == UserId);
        }

        public async Task<List<ModEntity>?> ModListPageSearch(int Skip, int Take, string Search)
        {
            IQueryable<ModEntity> Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).ModEntity.Include(x => x.ModTypeEntities).ThenInclude(x => x.Types).Include(x => x.ModVersionEntities);
            Context = Context.Where(x => x.SoftDeleted == false);
            if (!string.IsNullOrWhiteSpace(Search))
            {
                Context = Context.Where(x => x.Name.Contains(Search));
            }
            Context = Context.Where(x =>
            x.ModVersionEntities.Any(y => y.ApproveModVersionEntity.Status == ((int)ApproveModVersionStatusEnum.Approved).ToString()) ||
            x.ModVersionEntities.Any(y => y.Status == ((int)ApproveModVersionStatusEnum.Approved).ToString()));
            return await Context.OrderByDescending(x => x.DownloadCount).ThenBy(x => x.CreatedAt).Skip(Skip).Take(Take).ToListAsync();
        }

        public List<ModVersionEntity> GetVersionsByModIds(List<string> modIds, DateTime? since)
        {
            if (modIds == null || modIds.Count == 0)
                return new List<ModVersionEntity>();

            var ctx = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);

            var approved = ((int)ApproveModVersionStatusEnum.Approved).ToString();
            IQueryable<ModVersionEntity> q = ctx.ModVersionEntity
                .Include(v => v.Files)
                .Include(v => v.Mod)
                .Where(v => v.ModId != null && modIds.Contains(v.ModId) && v.Mod != null && !v.Mod.SoftDeleted &&
                    v.ApproveModVersionEntity != null && v.ApproveModVersionEntity.Status == approved);

            if (since.HasValue)
            {
                q = q.Where(v => v.CreatedAt.HasValue && v.CreatedAt > since.Value);
            }

            var list = q.OrderByDescending(v => v.CreatedAt).ThenByDescending(v => v.VersionNumber).ToList();

            // 清理返回结果中不要暴露的字段
            foreach (var v in list)
            {
                if (v.Mod != null)
                {
                    // 去除 Mod 中的版本列表，避免递归/多余数据
                    v.Mod.ModVersionEntities = null;
                }
                if (v.Files != null)
                {
                    // 隐藏文件的本地存储路径
                    v.Files.Path = null;
                }
            }

            return list;
        }

        public async Task<string?> DownloadAndSaveFileFromJsonAsync(string json, CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            JToken token;
            try
            {
                token = JToken.Parse(json);
            }
            catch
            {
                return null;
            }

            // 尝试从多种可能的字段位置提取下载 URL（兼容旧格式和示例中的嵌套结构）
            string? binaryUrl = (string?)token["binary_url"]
                                ?? (string?)token["download"]?["binary_url"]
                                ?? (string?)token.SelectToken("download.binary_url")
                                ?? (string?)token.SelectToken("download.url")
                                ?? (string?)token["download_url"];

            if (string.IsNullOrWhiteSpace(binaryUrl))
                return null;

            // 尝试优先使用返回的 filename 字段
            string? filenameFromJson = (string?)token["filename"];
            long? fileSizeFromJson = token["filesize"]?.Value<long?>() ?? token["filesize_uncompressed"]?.Value<long?>();

            var guid = Guid.NewGuid().ToString();
            var filePathRoot = _configuration["FilePath"];
            if (string.IsNullOrWhiteSpace(filePathRoot)) return null;

            try
            {
                Directory.CreateDirectory(filePathRoot);

                using var http = new HttpClient();
                http.DefaultRequestHeaders.Accept.Clear();
                http.DefaultRequestHeaders.Accept.Add(new System.Net.Http.Headers.MediaTypeWithQualityHeaderValue("application/octet-stream"));

                using var resp = await http.GetAsync(binaryUrl, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
                if (!resp.IsSuccessStatusCode) return null;

                // 先尝试从 filename 字段获取扩展名，否则从 URL 路径或 content-type 推断
                string ext = string.Empty;
                if (!string.IsNullOrWhiteSpace(filenameFromJson))
                {
                    ext = Path.GetExtension(filenameFromJson) ?? string.Empty;
                }

                if (string.IsNullOrEmpty(ext))
                {
                    try
                    {
                        ext = Path.GetExtension(new Uri(binaryUrl).LocalPath) ?? string.Empty;
                    }
                    catch
                    {
                        ext = string.Empty;
                    }
                }

                if (string.IsNullOrEmpty(ext))
                {
                    var mediaType = resp.Content.Headers.ContentType?.MediaType;
                    ext = GetExtensionFromContentType(mediaType) ?? string.Empty;
                }

                var fileName = (!string.IsNullOrWhiteSpace(filenameFromJson) ? Path.GetFileName(filenameFromJson) : guid + ext);
                if (string.IsNullOrWhiteSpace(Path.GetExtension(fileName)) && !string.IsNullOrEmpty(ext))
                    fileName = fileName + ext;

                var fullPath = Path.Combine(filePathRoot, guid + Path.GetExtension(fileName));

                using var stream = await resp.Content.ReadAsStreamAsync(cancellationToken);
                using var fs = new FileStream(fullPath, FileMode.Create, FileAccess.Write, FileShare.None);
                await stream.CopyToAsync(fs, cancellationToken);

                return fullPath;
            }
            catch
            {
                return null;
            }
        }

        private static string? GetExtensionFromContentType(string? contentType)
        {
            if (string.IsNullOrWhiteSpace(contentType)) return null;
            return contentType.ToLowerInvariant() switch
            {
                "image/jpeg" => ".jpg",
                "image/png" => ".png",
                "image/gif" => ".gif",
                "application/zip" => ".zip",
                "application/octet-stream" => ".bin",
                "application/pdf" => ".pdf",
                "text/plain" => ".txt",
                "application/x-rar-compressed" => ".rar",
                _ => null
            };
        }
    }
}