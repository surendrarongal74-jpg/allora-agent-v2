# DeepSeek on a free Kaggle GPU

Run DeepSeek-R1-Distill-Qwen-32B on Kaggle's free **GPU T4 x2** and use it as ALLORA's model, with no
API bill. The notebook is [`kaggle/allora-deepseek-kaggle.ipynb`](../kaggle/allora-deepseek-kaggle.ipynb).

## Steps

1. On kaggle.com: **Create → New Notebook → File → Import Notebook**, and upload
   `kaggle/allora-deepseek-kaggle.ipynb`.
2. In the right panel: **Accelerator → GPU T4 x2** and **Internet → On** (phone-verified account).
3. **Run all.** The first run downloads about 20 GB and takes roughly 10 minutes.
4. Copy the block it prints (`PI_DEFAULT_PROVIDER=local`, `RAKAZO_LOCAL_MODELS_URL=https://….trycloudflare.com/v1`,
   `RAKAZO_LOCAL_MODELS_API_KEY=…` and the rest) into ALLORA's `.env`, replacing the FreeLLMAPI lines,
   and restart the API and worker.

The notebook puts Ollama behind a small proxy that only answers requests carrying the printed key,
then opens a Cloudflare quick tunnel to it, so the model is reachable over HTTPS without exposing
Ollama itself. See [Local models](./self-host-models.md#local-models) for every setting.

## Choosing the model

| `MODEL`           | Size (Q4) | Notes                                             |
| ----------------- | --------- | ------------------------------------------------- |
| `deepseek-r1:32b` | 20 GB     | Strongest that fits; split across both T4s        |
| `deepseek-r1:14b` | 9 GB      | Fits on one T4, faster replies                    |
| `deepseek-r1:8b`  | 5.2 GB    | R1-0528 on Qwen3; fastest, best at tool calls     |

## Limits to know

- Kaggle sessions stop after 12 hours, and the free GPU quota is about 30 hours a week. Keep the
  FreeLLMAPI settings handy as the fallback when the notebook is off.
- The tunnel address changes on every restart: paste the new `RAKAZO_LOCAL_MODELS_URL` each time.
- These models read text only, so screenshot-based computer tools are unavailable while they are the model.
- T4s are slow for a 32B model (a few tokens a second), and R1 models think before answering, so
  the notebook's output block raises ALLORA's stream timeouts to 10 minutes.
- Check Kaggle's terms for your use: notebooks are meant for data-science work, not always-on hosting.
