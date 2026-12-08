# Using your local Ollama models in the deployed chatbot

The deployed chatbot runs on Cloudflare's network, so it can't reach `localhost` on your machine. To use your own Ollama models there, expose Ollama through a Cloudflare Tunnel and save the tunnel URL as your Ollama host in your AI settings on the course website. (When you run the chatbot locally with `pnpm dev`, none of this is needed: it finds Ollama at `http://localhost:11434`.)

## 1. Allow the website's origin

Ollama only accepts browser requests from origins it knows. Set `OLLAMA_ORIGINS` before starting Ollama so the website's own checks keep working:

```sh
OLLAMA_ORIGINS="https://ai-web.dev" ollama serve
```

(On macOS with the Ollama app, run `launchctl setenv OLLAMA_ORIGINS "https://ai-web.dev"` and restart the app.)

## 2. Start a quick tunnel

```sh
cloudflared tunnel --url http://localhost:11434 --http-host-header localhost:11434
```

`--http-host-header` rewrites the `Host` header, because Ollama rejects hosts it doesn't recognise. `cloudflared` prints a URL like `https://random-words.trycloudflare.com`. Keep the command running.

## 3. Save the host

Open the course website, then your profile → **AI settings**, and set the Ollama host to the tunnel URL. Pick the model you want as the Ollama model if you want it to be your default.

## 4. Check it works

Reload the chatbot. Your Ollama models appear in the model picker under **Local (Ollama)**, with their size and quantization on hover. If the list is empty:

- Check the tunnel is still running and the URL matches your saved host.
- Open `<tunnel URL>/api/tags` in a browser; it should list your models.
- The chatbot waits at most 3 seconds for your host, and remembers the answer for a minute, so give it a moment after a change.

Models that report thinking support offer **Thinking off** and **High effort**. Models without tool support can chat but can't use tools.

## 5. Stop the tunnel

Press `Ctrl+C` in the terminal running `cloudflared`. The URL stops working immediately, and your Ollama models disappear from the picker within a minute.

## How the chatbot uses your host

- **Discovery:** the Worker reads your saved host from your account, then calls `GET <host>/api/tags` for the list and `POST <host>/api/show` for each model, all under one 3-second timeout. Only `http` and `https` hosts are accepted. An unreachable host just means no Ollama models; everything else keeps working.
- **Caching:** the answer is cached for 60 seconds per host, in each Worker instance. After starting or stopping Ollama, or changing your saved host, the picker can take up to a minute to catch up.
- **Ids:** Ollama models appear as `ollama/<name>`. They have no price, so the cost meter shows "cost unknown" for them, never free.
- **Default model:** if Ollama is your active backend in your AI settings and it's reachable, your saved Ollama model is the chatbot's default. Otherwise the default is your saved gateway model.
- **Not your gateway:** requests to Ollama go straight from the Worker to your tunnel URL. They don't pass through your AI Gateway, so they don't appear in its logs and aren't cached there.
- **The `local` guardrail tier is separate:** `GUARDRAIL_TIER=local` still uses the operator's `OLLAMA_BASE_URL`, not your saved host. The deployed app uses the `simple` tier.

## What your models can do

- **Tools:** only models that report tool support can call tools (docs search, issue tracker, code execution). Others can chat, with no tools.
- **Thinking:** models that report thinking support offer **Thinking off** and **High effort**. The Ollama provider only accepts a boolean `think`, so named levels such as low or medium aren't offered, whatever levels Ollama reports.
- **Size and quantization** show in the picker's hover card.

## Security: read this

**Anyone who has the tunnel URL can use your Ollama.** There's no login on it. Quick tunnels get a new random URL each time and last only while the command runs, which is why they're the recommended option. Don't share the URL, don't leave the tunnel running when you're not using it, and don't post it in screenshots or issues.

## Optional: a named tunnel

If you want a stable hostname, create a named tunnel in your own Cloudflare account (see Cloudflare's [Tunnel documentation](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)) and point it at `http://localhost:11434` with the same host-header rewrite (`httpHostHeader: localhost:11434` in the tunnel's ingress configuration). A stable URL is easier to save once, but it stays reachable for anyone who learns it, so put it behind Cloudflare Access if you can.
