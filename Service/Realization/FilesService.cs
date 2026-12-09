using EF;
using EF.Interface;
using Entity.Approve;
using Entity.File;
using Entity.Mod;
using Microsoft.EntityFrameworkCore;
using Service.Interface;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace Service.Realization
{
    public class FilesService : IFilesService
    {
        private readonly ICreateDBContextService _IDbContextServices;

        public FilesService(ICreateDBContextService iDbContextServices)
        {
            _IDbContextServices = iDbContextServices;
        }

        public bool AddFilesAndApprove(FilesEntity filesEntity, ApproveModVersionEntity approveModVersionEntity)
        {
            using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var strategy = context.Database.CreateExecutionStrategy();

            try
            {
                // 让执行策略在出现可重试异常时重试整个委托（包括事务）
                strategy.Execute(() =>
                {
                    using var transaction = context.Database.BeginTransaction();
                    try
                    {
                        var modVersionEntity = context.ModVersionEntity.FirstOrDefault(x => x.VersionId == approveModVersionEntity.VersionId);
                        if (modVersionEntity == null)
                        {
                            transaction.Rollback();
                            return;
                        }

                        modVersionEntity.FilesId = filesEntity.FilesId;
                        context.Update(modVersionEntity);

                        // 使用同步 Add，确保在 delegate 内统一提交
                        context.Add(filesEntity);
                        context.Add(approveModVersionEntity);

                        context.SaveChanges();
                        transaction.Commit();
                    }
                    catch
                    {
                        try { transaction.Rollback(); } catch { }
                        throw;
                    }
                });

                return true;
            }
            catch
            {
                // 最终失败返回 false（执行策略已负责重试）
                return false;
            }
        }

        public FilesEntity GetFilesEntityById(string FileId)
        {
            return _IDbContextServices.CreateContext(ReadOrWriteEnum.Read).FilesEntity.FirstOrDefault(x => x.FilesId == FileId);
        }

        public ModEntity AddModDownLoadCount(string FileId)
        {
            var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Write);
            var modVersion = context.ModVersionEntity.FirstOrDefault(x => x.FilesId == FileId);
            var mod = context.ModEntity.FirstOrDefault(x => x.ModId == modVersion.ModId);
            mod.DownloadCount = mod.DownloadCount + 1;
            context.ModEntity.Update(mod);
            if (context.SaveChanges() > 0)
            {
                mod.ModVersionEntities = new List<ModVersionEntity>() { modVersion };
                return mod;
            }
            return null;
        }

        public ModEntity CheckMod(string FileId)
        {
            var Context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);
            return Context.ModEntity.Include(x => x.ModVersionEntities).Where(x => x.ModVersionEntities.Any(y => y.FilesId == FileId)).FirstOrDefault();
        }

        public bool CanDownloadModFile(string fileId, string? userId, bool isReviewer)
        {
            using var context = _IDbContextServices.CreateContext(ReadOrWriteEnum.Read);
            var approved = ((int)ApproveModVersionStatusEnum.Approved).ToString();
            return context.ModVersionEntity.Any(v => v.FilesId == fileId && v.Mod != null && !v.Mod.SoftDeleted &&
                (v.ApproveModVersionEntity != null && v.ApproveModVersionEntity.Status == approved ||
                 isReviewer || (!string.IsNullOrEmpty(userId) && v.Mod.CreatorUserId == userId)));
        }
    }
}
