# Mods

Mod 管理平台，提供游戏与 Mod 列表、版本管理、订阅、评分、文件上传下载和审核等功能。后端使用 ASP.NET Core，仓库中包含 Vue 和 React 前端。

## 技术栈

- 后端：.NET 10、ASP.NET Core、Entity Framework Core、Autofac
- 数据与缓存：SQL Server、Redis、HybridCache
- 认证与接口：JWT Bearer、Swagger
- 前端：Vue 3 + Vite；React + Next.js

## 项目结构

| 路径 | 说明 |
| --- | --- |
| `ModsAPI` | API 控制器、中间件、配置和前端资源 |
| `Service` | 业务逻辑 |
| `EF` | 数据库上下文和连接创建 |
| `Entity` | 数据实体与统一响应类型 |
| `ViewEntity` | 接口视图模型 |
| `Redis` | Redis 连接与缓存服务 |
| `ModsAPI\wwwroot\vue\Mod` | Vue 前端 |
| `ModsAPI\wwwroot\Mods-React\Mods` | React 前端 |

## 本地开发

### 环境准备

- Visual Studio 2026 或 .NET 10 SDK。
- 可访问的 SQL Server 和 Redis；Redis 需支持项目使用的数据库编号 0 至 4。
- 运行前端时需要 Node.js 和 npm。
- 准备与实体模型兼容的 SQL Server 数据库。仓库未提供 EF 迁移或数据库初始化脚本，应用也不会自动创建数据库。

### 配置后端

在 `ModsAPI\appsettings.json` 或环境变量中配置以下项目。该文件已由 `.gitignore` 忽略；请勿提交密码、JWT 密钥或其他凭据。以下仅为配置结构示例，必须替换占位值：

```json
{
  "Ip": "localhost",
  "Port": "6379",
  "Password": "",
  "Timeout": "5000",
  "DB": "0",
  "WriteConnectionString": "替换为 SQL Server 写入连接字符串",
  "ReadConnectionString": "替换为 SQL Server 读取连接字符串",
  "FilePath": "替换为文件存储目录",
  "CorsUrls": ["http://localhost:5173"],
  "PermitLimit": 50,
  "QueueLimit": 50,
  "JwtSettings": {
    "Issuer": "替换为签发者",
    "Audience": "替换为受众",
    "SecrentKey": "替换为安全的签名密钥",
    "Expirces": 3600,
    "RefreshTokenExpirces": 86400
  },
  "Smtp": [],
  "ModIo": {
    "Token": ""
  }
}
```

- `Timeout` 为 Redis 连接超时，单位为毫秒；`DB` 是原有 Redis 连接的默认数据库，具体调用也会指定数据库编号。
- `ReadConnectionString` 供读取使用；未配置时，EF 的读取上下文回退到写入连接。部分 API 日志查询直接使用读取连接，请为这些功能显式配置有效的读取连接字符串。
- `FilePath` 必须指向应用进程有权限访问的文件目录。下载使用文件记录中的实际路径，仅允许该目录内的文件，且不跟随目录或文件链接；历史文件无需重命名或修改数据库。
- `PermitLimit` 和 `QueueLimit` 分别控制指定接口的并发上限和排队数量。
- `Smtp` 用于邮件验证码，按需配置 `Server`、`SmtpPort`、`SenderEmail` 和 `SenderPassword`；发送邮件使用 SSL 连接。
- `ModIo:Token` 用于相关 Mod.io 接口，按需配置。

### 生成与启动 API

在仓库根目录执行：

```powershell
dotnet restore ModsAPI.sln
dotnet build ModsAPI.sln
dotnet run --project .\ModsAPI\ModsAPI.csproj
```

也可以使用 Visual Studio 2026 打开 `ModsAPI.sln`，将 `ModsAPI` 设为启动项目。监听地址取决于本地启动配置或环境变量。

开发环境启用 Swagger，通常可通过应用地址下的 `/swagger` 访问。项目当前将 XML 文档输出路径配置为 `E:\Case\ModsAPI\ModsAPI\xml.xml`，Swagger 则从应用输出目录读取 `xml.xml`；如本机路径不匹配，需调整项目配置或将生成的 XML 文档放到应用输出目录。

### 启动前端

Vue 项目：

```powershell
Set-Location .\ModsAPI\wwwroot\vue\Mod
npm install
npm run dev
```

Vue 页面使用 `VITE_API_BASE_URL` 指定包含 `/api` 的后端地址；部分代码使用 `src\axios.js` 中的固定地址，本地运行时也需检查该配置。

React 项目：

```powershell
Set-Location .\ModsAPI\wwwroot\Mods-React\Mods
npm install
npm run dev
```

React 开发服务器使用端口 5173；`NEXT_PUBLIC_API_URL` 指定后端根地址，不含 `/api`。前端来源应加入后端 `CorsUrls`。API 当前未启用静态文件中间件，前端需通过开发服务器或其他静态文件服务器提供。

## API

路由通常为 `/api/控制器/操作`。部分操作需要 JWT 认证；审核与统计等接口还要求相应角色。统一响应模型使用 PascalCase 字段：`ResultCode`、`ResultMsg` 和 `ResultData`。

例如，查询 Mod 列表：

```http
POST /api/Mod/ModListPage
Content-Type: application/json

{
  "Skip": "0",
  "Take": "10",
  "Search": "",
  "Types": [],
  "GameId": "游戏 ID"
}
```

其他接口包括登录注册、游戏列表、Mod 详情和版本、用户订阅、文件及审核；完整参数和授权要求请查看控制器或开发环境 Swagger。

## 许可证

本项目采用 [MIT License](LICENSE)。