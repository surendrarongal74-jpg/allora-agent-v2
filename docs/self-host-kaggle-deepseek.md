# DeepSeek on a free Kaggle GPU

Run DeepSeek-R1-Distill-Qwen-32B on Kaggle's free **GPU T4 x2** and use it as ALLORA's model, with no
API bill. The notebook is [`kaggle/allora-deepseek-kaggle.ipynb`](../kaggle/allora-deepseek-kaggle.ipynb).

## Steps

1. Open the notebook on GitHub and download the `.ipynb` file.
2. On kaggle.com, choose **Create → New Notebook → File → Import Notebook**, then upload it.
3. In the right panel, choose **Accelerator → GPU T4 x2** and turn **Internet → On**. Kaggle may require account verification before GPU access.
4. Run the notebook cells. The first run downloads the selected model (about 20 GB for the 32B Q4 model).
5. When the notebook prints its **Server URL**, **API key**, and **Model ID**, open ALLORA **Settings → Models → Free cloud GPU → Add a cloud model endpoint**. Paste those three values and save.
6. If this is your first model connection, ALLORA can set it as the main model. Otherwise, select it from **Main model** after saving. Keep another model as a backup because the notebook can stop.

You do not need to edit ALLORA's server `.env` file when using the app's model settings. Self-hosted deployments can still use the environment-variable block printed by the notebook. Keep the Kaggle notebook private, and never publish its output while it contains the live API key.

The notebook puts Ollama behind a small proxy that only answers requests carrying the printed key,
then opens a temporary HTTPS tunnel. The URL is reachable from the internet, so keep the key private
and do not publish the notebook output. This is experimental, user-owned compute; it is not a stable
or always-on service. See [Local models](./self-host-models.md#local-models) for the self-hosted
environment-variable option.

## Choosing the model

| `MODEL`           | Size (Q4) | Notes                                             |
| ----------------- | --------- | ------------------------------------------------- |
| `deepseek-r1:32b` | 20 GB     | Strongest that fits; split across both T4s        |
| `deepseek-r1:14b` | 9 GB      | Fits on one T4, faster replies                    |
| `deepseek-r1:8b`  | 5.2 GB    | R1-0528 on Qwen3; fastest, best at tool calls     |

## Limits to know

- Kaggle sessions are temporary (the documented CPU/GPU session ceiling is up to 12 hours), and
  free GPU availability and quotas are limited and can change. Keep another model configured as a fallback.
- The temporary server URL changes after a restart. Update the **Server URL** on the saved ALLORA model connection and reconnect it.
- These models read text only, so screenshot-based computer tools are unavailable while they are the model.
- T4s are slow for a 32B model (a few tokens a second), and R1 models think before answering, so
  the notebook's output block raises ALLORA's stream timeouts to 10 minutes.
- Treat this as experimental personal compute, not an always-on production host. Use it only while
  the Kaggle session is active and follow Kaggle's current notebook rules and quota limits. Do not
  attempt to bypass session, quota, or account restrictions.
