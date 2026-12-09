using Autofac;
using Autofac.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.IdentityModel.Tokens;
using ModsAPI.Middlewares;
using ModsAPI.tools;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.OpenApi;
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container.
builder.Host
.UseServiceProviderFactory(new AutofacServiceProviderFactory())
.ConfigureContainer<ContainerBuilder>(builder =>
{
    builder.RegisterModule(new AutofacModuleRegister());
});
builder.Services.AddControllers().AddNewtonsoftJson(options =>
{
    //设置JSON返回数据格式大小写与Model一致
    options.SerializerSettings.ContractResolver = new DefaultContractResolver();
    //设置一般API的日期格式
    options.SerializerSettings.DateFormatString = "yyyy-MM-dd HH:mm:ss";
    options.SerializerSettings.ReferenceLoopHandling = ReferenceLoopHandling.Ignore;
});
builder.Services.AddHttpClient();
var redisHost = builder.Configuration["Ip"];
if (string.IsNullOrWhiteSpace(redisHost))
{
    throw new InvalidOperationException("Redis Ip is not configured.");
}
if (!int.TryParse(builder.Configuration["Port"], out var redisPort) || redisPort is < 1 or > 65535)
{
    throw new InvalidOperationException("Redis Port is invalid.");
}
var redisOptions = new ConfigurationOptions
{
    Password = builder.Configuration["Password"] ?? string.Empty,
    ConnectTimeout = int.TryParse(builder.Configuration["Timeout"], out var redisTimeout) ? redisTimeout : 5000,
    DefaultDatabase = 1,
    AbortOnConnectFail = false
};
redisOptions.EndPoints.Add(redisHost, redisPort);
builder.Services.AddStackExchangeRedisCache(options =>
{
    options.ConfigurationOptions = redisOptions;
    options.InstanceName = "HybridCache:";
});
builder.Services.AddHybridCache();
builder.Services.AddSingleton<IHttpContextAccessor, HttpContextAccessor>();
builder.Services.Configure<JwtSettings>(builder.Configuration.GetSection("JwtSettings"));
builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
}).AddJwtBearer(opt =>
{
    var jwtSettings = builder.Configuration.GetSection("JwtSettings").Get<JwtSettings>();
    byte[] keyBytes = Encoding.UTF8.GetBytes(jwtSettings.SecrentKey);
    var secKey = new SymmetricSecurityKey(keyBytes);
    opt.Events = new JwtBearerEvents
    {
        OnTokenValidated = context =>
        {
            var helper = context.HttpContext.RequestServices.GetRequiredService<JwtHelper>();
            if (!helper.ValidateSession(context.Principal?.FindFirst("UserId")?.Value, context.Principal?.FindFirst("SecurityStamp")?.Value))
                context.Fail("Invalid session");
            return Task.CompletedTask;
        }
    };
    opt.TokenValidationParameters = new()
    {
        ValidateIssuer = true, //验证颁发者
        ValidIssuer = jwtSettings.Issuer,
        ValidateAudience = true,  // 验证使用者
        ValidAudience = jwtSettings.Audience,
        ValidateLifetime = true, //是否验证Token有效期，使用当前时间与Token的Claims中的NotBefore和Expires对比
        ValidateIssuerSigningKey = true, //验证秘钥
        IssuerSigningKey = secKey,
        RequireExpirationTime = true,//要求Token的Claims中必须包含Expires
        ClockSkew = TimeSpan.Zero, //允许服务器时间偏移量300秒，即我们配置的过期时间加上这个允许偏移的时间值，才是真正过期的时间(过期时间 + 偏移值)你也可以设置为0，ClockSkew = TimeSpan.Zero
    };

});
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(s =>
{
    s.AddSecurityDefinition("bearer", new OpenApiSecurityScheme
    {
        Description = "请输入 token",
        Name = "Authorization",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.Http,
        BearerFormat = "JWT",
        Scheme = "bearer"
    });

    s.AddSecurityRequirement(document => new OpenApiSecurityRequirement
    {
        [new OpenApiSecuritySchemeReference("bearer", document)] = []
    });

    s.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Swagger",
        Version = "V1",
        Description = "Swagger测试接口"
    });

    var path = Path.Combine(AppContext.BaseDirectory, "xml.xml");
    s.IncludeXmlComments(path, true);
    s.OrderActionsBy(o => o.RelativePath);
});
builder.Services.AddRateLimiter(rateOptions =>
{
    rateOptions.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    rateOptions.AddPolicy("PasswordReset", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(10), QueueLimit = 0 }))
    .AddConcurrencyLimiter(policyName: "Concurrency", options =>
    {
        options.PermitLimit = Convert.ToInt32(builder.Configuration["PermitLimit"]);//时间窗口内允许的最大请求;
        options.QueueProcessingOrder = QueueProcessingOrder.OldestFirst;
        options.QueueLimit = Convert.ToInt32(builder.Configuration["QueueLimit"]);// 队列中允许的最大请求数
    });
});
builder.Services.AddSingleton<IHttpContextAccessor, HttpContextAccessor>();
builder.Services.AddCors(cor =>
{
    var cors = builder.Configuration.GetSection("CorsUrls").GetChildren().Select(p => p.Value);
    cor.AddPolicy("Cors", policy =>
    {
        policy.WithOrigins(cors.ToArray()) //设置允许的请求头
              .SetIsOriginAllowedToAllowWildcardSubdomains()
              .AllowAnyHeader() //允许所有请求头
              .AllowAnyMethod() //允许任何方法
              .AllowCredentials() //允许跨源凭据
              .SetPreflightMaxAge(TimeSpan.FromSeconds(2520));
    });
});

var app = builder.Build();
//Configure the HTTP request pipeline.

//app.UseFileServer(new FileServerOptions()
//{
//    FileProvider = new PhysicalFileProvider(Path.Combine(Directory.GetCurrentDirectory(), @"wwwroot")),
//    RequestPath = new PathString("/wwwroot"),
//    EnableDirectoryBrowsing = true
//});//静态文件访问
//DefaultFilesOptions defaultFilesOptions = new DefaultFilesOptions();
//defaultFilesOptions.DefaultFileNames.Clear();
//defaultFilesOptions.DefaultFileNames.Add("/html/Login/Index.html");
//app.UseDefaultFiles(defaultFilesOptions);
//app.UseStaticFiles();

if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();
    app.UseSwagger();
    app.UseSwaggerUI(c => c.SwaggerEndpoint("/swagger/v1/swagger.json", "My API v1"));
}

app.UseRouting();
app.UseRateLimiter();
app.UseHttpsRedirection();

app.UseMiddleware<ExceptionHandlingMiddleware>();
app.UseMiddleware<IpBlockMiddleware>();

app.UseCors("Cors");
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.Run();
