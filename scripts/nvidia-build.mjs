import { readFileSync } from "node:fs";

const apiKey = process.env.NVIDIA_API_KEY;
const model = process.env.NVIDIA_MODEL_ID;
const prompt = readFileSync(0, "utf8").trim();

if (!apiKey || !model) {
  console.error("Set NVIDIA_API_KEY and NVIDIA_MODEL_ID in your local environment.");
  process.exitCode = 1;
} else if (!prompt) {
  console.error("Pipe a software or design prompt to this command on stdin.");
  process.exitCode = 1;
} else if (prompt.length > 12_000) {
  console.error("Prompt must not exceed 12,000 characters.");
  process.exitCode = 1;
} else {
  const response = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content: "Help with software engineering and product design. Do not request or process patient information, credentials, or secrets. State uncertainty and distinguish verified facts from suggestions.",
        },
        { role: "user", content: prompt },
      ],
      max_tokens: 1200,
      temperature: 0.2,
      stream: false,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    console.error(`NVIDIA API returned HTTP ${response.status}. Check the model, key, and account limits.`);
    process.exitCode = 1;
  } else {
    const result = await response.json();
    const answer = result?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) {
      console.error("NVIDIA API returned an empty or invalid response.");
      process.exitCode = 1;
    } else {
      process.stdout.write(`${answer.trim()}\n`);
    }
  }
}
