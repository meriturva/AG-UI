using System.ClientModel;
using System.Runtime.CompilerServices;
using AGUI.Abstractions;
using AGUI.Server;
using Microsoft.Agents.AI;
using Microsoft.Agents.AI.Hosting.AGUI.AspNetCore;
using Microsoft.Extensions.AI;
using OpenAI;

var builder = WebApplication.CreateBuilder(args);

// 1. Abilita CORS per Angular in locale
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
        policy.WithOrigins("http://localhost:4200")
              .AllowAnyHeader()
              .AllowAnyMethod());
});

// 2. Registra i servizi AG-UI
builder.Services.AddAGUIServer();

var app = builder.Build();
app.UseCors();

// 3. Configura il client per l'API compatibile OpenAI del server Llama locale
var endpoint = builder.Configuration["LocalLlm:Endpoint"]
    ?? throw new InvalidOperationException("LocalLlm:Endpoint mancante.");
var model = builder.Configuration["LocalLlm:Model"]
    ?? throw new InvalidOperationException("LocalLlm:Model mancante.");

var openAiClient = new OpenAIClient(
    new ApiKeyCredential("not-required"),
    new OpenAIClientOptions { Endpoint = new Uri(endpoint) }
);

IChatClient baseClient = openAiClient
    .GetChatClient(model)
    .AsIChatClient();

IChatClient chatClient = new ChatClientBuilder(baseClient)
    .Use(getResponseFunc: null, getStreamingResponseFunc: (messages, options, innerClient, ct) =>
        StreamResponseAsync(messages, options, innerClient, app.Logger, ct))
    .Build();

AIAgent agent = chatClient.AsAIAgent(
    name: "LocalAssistant",
    instructions: "Sei un assistente integrato in una pagina web. Usa sempre il contesto della pagina per rispondere in modo preciso e conciso in italiano."
);

app.MapAGUIServer("/agent", agent);

app.Run(builder.Configuration["AGUI_URL"] ?? "http://localhost:5000");

static async IAsyncEnumerable<ChatResponseUpdate> StreamResponseAsync(
    IEnumerable<ChatMessage> messages,
    ChatOptions? options,
    IChatClient innerClient,
    ILogger logger,
    [EnumeratorCancellation] CancellationToken ct)
{
    var effectiveOptions = options?.Clone() ?? new ChatOptions();

    if (options is not null
        && options.TryGetRunAgentInput(out RunAgentInput? input)
        && input.Context?.Count > 0)
    {
        var contextBlock = string.Join("\n", input.Context.Select(c => $"- {c.Description}: {c.Value}"));
        Console.WriteLine($"[AG-UI Context ricevuto]\n{contextBlock}\n");

        effectiveOptions.Instructions = string.IsNullOrWhiteSpace(effectiveOptions.Instructions)
            ? $"Contesto attuale della pagina web dell'utente:\n{contextBlock}"
            : $"{effectiveOptions.Instructions}\n\nContesto attuale della pagina web dell'utente:\n{contextBlock}";
    }

    await using var updates = innerClient.GetStreamingResponseAsync(messages, effectiveOptions, ct).GetAsyncEnumerator(ct);
    while (true)
    {
        bool hasNext;
        try
        {
            hasNext = await updates.MoveNextAsync();
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            logger.LogError(ex, "Errore durante la richiesta al modello locale.");
            throw;
        }

        if (!hasNext)
            break;

        var update = updates.Current;
        if (!string.IsNullOrEmpty(update.Text))
            Console.Write(update.Text);

        yield return update;
    }
    Console.WriteLine();
}