// Demo seed data (TDD 1.2): users, 5 DocBridge-enabled teams across regions + 1 disabled team, binders, nested folders.
// Talks only to public APIs (auth register/login/token + platform admin routes), so it works locally and on AWS:
//
//   dotnet run --project tools/seed -- --api http://localhost:8080 [--perf]
//
// Env: SEED_PASSWORD (demo user password), PLATFORM_ADMIN_CLIENT_SECRET (platform-admin service client).
// --perf also creates perf@demo.docbridge.test with 50 teams for the <1 s destination-browser check.
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

var api = ArgValue("--api") ?? Environment.GetEnvironmentVariable("DOCBRIDGE_API_URL") ?? "http://localhost:8080";
var password = Environment.GetEnvironmentVariable("SEED_PASSWORD") ?? "Demo-Password-2026";
var adminSecret = Environment.GetEnvironmentVariable("PLATFORM_ADMIN_CLIENT_SECRET")
    ?? throw new InvalidOperationException("PLATFORM_ADMIN_CLIENT_SECRET is required");
using var http = new HttpClient { BaseAddress = new Uri(api.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(30) };

var alice = await EnsureUser("alice@demo.docbridge.test", "Alice Coordinator");
var pranathi = await EnsureUser("pranathidemo@test.com", "pranathidemo");
var bob = await EnsureUser("bob@demo.docbridge.test", "Bob Teammate");
var carol = await EnsureUser("carol@demo.docbridge.test", "Carol Outsider");

if ((await Get<JsonElement>("destinations/teams", alice.Token)).GetArrayLength() > 0)
{
    Console.WriteLine("Seed data already present for alice; nothing to do.");
}
else
{
    var admin = await AdminToken();
    var teams = new (string Name, string Region, bool Enabled, bool Bob)[]
    {
        ("Boston General - Oncology", "US", true, true),
        ("Berlin Charite - Cardiology", "DE", true, true),
        ("Mayo Clinic - Neurology", "US", true, false),
        ("Munich Biotech - Phase II", "DE", true, false),
        ("Toronto Research - Pediatrics", "CA", true, false),
        ("Legacy Archive (DocBridge disabled)", "US", false, false),
    };
    foreach (var t in teams)
    {
        var teamId = await Create($"admin/teams", new { name = t.Name, region = t.Region, docbridgeEnabled = t.Enabled }, admin);
        await AddMember(teamId, alice.Id, admin);
        await AddMember(teamId, pranathi.Id, admin);
        if (t.Bob)
        {
            await AddMember(teamId, bob.Id, admin);
        }
        foreach (var binderName in new[] { "Regulatory Binder", "Site Operations Binder" })
        {
            var binderId = await Create($"admin/teams/{teamId}/binders", new { name = binderName }, admin);
            var regulatory = await Create($"admin/binders/{binderId}/folders", new { name = "Regulatory" }, admin);
            var irb = await Create($"admin/binders/{binderId}/folders", new { name = "IRB Approvals", parentFolderId = regulatory }, admin);
            await Create($"admin/binders/{binderId}/folders", new { name = "2026", parentFolderId = irb }, admin);
            await Create($"admin/binders/{binderId}/folders", new { name = "Protocols" }, admin);
        }
        Console.WriteLine($"team  {t.Name} ({t.Region}) {teamId}");
    }
    var outsiderTeam = await Create("admin/teams", new { name = "Outsider Lab", region = "US", docbridgeEnabled = true }, admin);
    await AddMember(outsiderTeam, carol.Id, admin);
    await Create($"admin/teams/{outsiderTeam}/binders", new { name = "Outsider Binder" }, admin);
}

if (args.Contains("--perf"))
{
    var perf = await EnsureUser("perf@demo.docbridge.test", "Perf Fifty Teams");
    var existing = (await Get<JsonElement>("destinations/teams", perf.Token)).GetArrayLength();
    var admin = await AdminToken();
    for (var i = existing; i < 50; i++)
    {
        var teamId = await Create("admin/teams", new { name = $"Perf Team {i + 1:00}", region = i % 2 == 0 ? "US" : "DE" }, admin);
        await AddMember(teamId, perf.Id, admin);
        await Create($"admin/teams/{teamId}/binders", new { name = "Perf Binder" }, admin);
    }
    Console.WriteLine("perf  perf@demo.docbridge.test has 50 teams");
}

Console.WriteLine();
// Console.WriteLine($"Users (password from SEED_PASSWORD): alice@demo.docbridge.test, bob@demo.docbridge.test (shares 2 teams with alice), carol@demo.docbridge.test (shares none)");
return;

string? ArgValue(string name) => args.SkipWhile(a => a != name).Skip(1).FirstOrDefault();

async Task<(Guid Id, string Token)> EnsureUser(string email, string name)
{
    using var register = await http.PostAsJsonAsync("auth/register", new { email, password, name });
    if (register.StatusCode is not (HttpStatusCode.Created or HttpStatusCode.Conflict))
    {
        throw new InvalidOperationException($"register {email}: {(int)register.StatusCode} {await register.Content.ReadAsStringAsync()}");
    }
    using var login = await http.PostAsJsonAsync("auth/login", new { email, password });
    login.EnsureSuccessStatusCode();
    var token = (await login.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;
    var payload = token.Split('.')[1].Replace('-', '+').Replace('_', '/');
    payload = payload.PadRight(payload.Length + (4 - payload.Length % 4) % 4, '=');
    var sub = JsonDocument.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(payload))).RootElement.GetProperty("sub").GetString()!;
    Console.WriteLine($"user  {email} {sub}");
    return (Guid.Parse(sub), token);
}

async Task<string> AdminToken()
{
    using var response = await http.PostAsJsonAsync("auth/token", new { clientId = "platform-admin", clientSecret = adminSecret, scope = "platform:admin" });
    response.EnsureSuccessStatusCode();
    return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;
}

async Task<Guid> Create(string path, object body, string token)
{
    using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    using var response = await http.SendAsync(request);
    if (!response.IsSuccessStatusCode)
    {
        throw new InvalidOperationException($"POST {path}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
    }
    return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
}

async Task AddMember(Guid teamId, Guid userId, string token)
{
    using var request = new HttpRequestMessage(HttpMethod.Post, $"admin/teams/{teamId}/members") { Content = JsonContent.Create(new { userId }) };
    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    using var response = await http.SendAsync(request);
    response.EnsureSuccessStatusCode();
}

async Task<T> Get<T>(string path, string token)
{
    using var request = new HttpRequestMessage(HttpMethod.Get, path);
    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    using var response = await http.SendAsync(request);
    response.EnsureSuccessStatusCode();
    return (await response.Content.ReadFromJsonAsync<T>())!;
}
