
require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const WebSocket = require("ws");
const crypto = require("crypto");
const { encode, decode } = require("@msgpack/msgpack");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;

const BASE_URL = (
  process.env.PUBLIC_BASE_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  "https://qambouz-ai-pro-1.onrender.com"
).replace(/\/$/, "");

const MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];

app.use(cors());
app.use(express.json({ limit: "10mb" }));

// ======================================
// Gemini AI
// ======================================

let aiClientPromise = null;

async function getAI() {
  if (!aiClientPromise) {
    aiClientPromise = import("@google/genai").then(
      ({ GoogleGenAI }) => {
        return new GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY
        });
      }
    );
  }

  return aiClientPromise;
}

function isTemporaryError(error) {
  const message = String(error?.message || "");
  const status = Number(error?.status || error?.code);

  return (
    [408, 429, 500, 502, 503, 504].includes(status) ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(message)
  );
}

// ======================================
// Home / Server status
// ======================================

app.get("/", (req, res) => {
  res.json({
    name: "QAMBOUZ AI PRO",
    status: "running",
    version: "2.4.0",

    ai: process.env.GEMINI_API_KEY
      ? "Gemini configured"
      : "Missing API key",

    voice: (
      process.env.FISH_AUDIO_API_KEY &&
      process.env.FISH_AUDIO_VOICE_ID
    )
      ? "Fish Audio configured"
      : "Missing voice settings",

    features: [
      "AI Conversation",
      "Fast Gemini Fallback",
      "Market Analysis",
      "Voice Assistant",
      "Live WebSocket TTS",
      "Telegram Publishing"
    ]
  });
});

// ======================================
// AI Chat
// ======================================

app.post("/chat", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        error: "Gemini API key is missing"
      });
    }

    const message = req.body?.message;

    if (
      !message ||
      typeof message !== "string" ||
      !message.trim()
    ) {
      return res.status(400).json({
        success: false,
        error: "Please send a valid message"
      });
    }

    const ai = await getAI();

    let lastError = null;

    for (const model of MODELS) {
      try {
        console.log(`Trying Gemini model: ${model}`);

        const response = await ai.models.generateContent({
          model: model,
          contents: message.trim(),

          config: {
            systemInstruction:
              "أنت سارة، المساعدة الذكية في تطبيق QAMBOUZ AI PRO. " +
              "تحدثي بأسلوب طبيعي وودود وواضح. " +
              "أجيبي بلغة المستخدم. ساعديه في الأسئلة العامة والتقنية " +
              "وتحليل الأسواق. لا تختلقي أسعاراً أو بيانات سوق غير متوفرة."
          }
        });

        const reply = response.text;

        if (!reply || !reply.trim()) {
          throw new Error("Gemini returned an empty response");
        }

        console.log(`Gemini success using: ${model}`);

        return res.json({
          success: true,
          reply: reply,
          model: model
        });

      } catch (error) {
        lastError = error;

        console.error(
          `Gemini error with ${model}:`,
          error.message
        );

        const status = Number(error.status || error.code);

        if ([400, 401, 403].includes(status)) {
          break;
        }

        console.log(`Trying next model after: ${model}`);
      }
    }

    console.error(
      "All Gemini models failed:",
      lastError?.message
    );

    const temporary =
      lastError && isTemporaryError(lastError);

    return res.status(temporary ? 503 : 500).json({
      success: false,

      error: temporary
        ? "خدمات Gemini مشغولة حالياً، يرجى المحاولة لاحقاً"
        : "تعذر الحصول على رد من Gemini"
    });

  } catch (error) {
    console.error("Chat server error:", error.message);

    return res.status(500).json({
      success: false,
      error: "حدث خطأ في الخادم"
    });
  }
});

// ======================================
// Existing general WebSocket (kept)
// ======================================

const wss = new WebSocket.Server({ server });

wss.on("connection", (socket) => {
  console.log("New WebSocket connection");

  socket.send(JSON.stringify({
    type: "connected",
    message: "QAMBOUZ AI PRO connected"
  }));

  socket.on("message", (message) => {
    console.log("Received:", message.toString());
  });

  socket.on("error", (error) => {
    console.error("WebSocket error:", error.message);
  });
});

// ======================================
// Sara voice streaming sessions
// ======================================

const ttsSessions = new Map();

app.post("/tts-session", (req, res) => {
  try {
    const apiKey = process.env.FISH_AUDIO_API_KEY;
    const voiceId = process.env.FISH_AUDIO_VOICE_ID;
    const text = req.body?.text;

    if (!apiKey || !voiceId) {
      return res.status(500).json({
        success: false,
        error: "Fish Audio settings are missing"
      });
    }

    if (!text || typeof text !== "string" || !text.trim()) {
      return res.status(400).json({
        success: false,
        error: "Please send valid text"
      });
    }

    const sessionId = crypto.randomUUID();

    ttsSessions.set(sessionId, text.trim());

    setTimeout(() => {
      ttsSessions.delete(sessionId);
    }, 180000);

    return res.json({
      success: true,
      streamUrl: `${BASE_URL}/tts-stream/${sessionId}`
    });

  } catch (error) {
    console.error("TTS session error:", error.message);

    return res.status(500).json({
      success: false,
      error: "تعذر إنشاء جلسة الصوت"
    });
  }
});

// ======================================
// Fish Audio Live WebSocket TTS
// ======================================
function splitTextForSpeech(input, maxChars = 220) {
  const text = String(input || "").trim();
  if (!text) return [];

  const sentences =
    text.match(/[^.!?؟؛。\n]+[.!?؟؛。\n]*/gu) || [text];

  const chunks = [];
  let current = "";

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (sentence.length <= maxChars) {
      const candidate = current
        ? `${current} ${sentence}`
        : sentence;

      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) chunks.push(current);
        current = sentence;
      }
      continue;
    }

    if (current) {
      chunks.push(current);
      current = "";
    }

    const words = sentence.split(/\s+/u);
    let part = "";

    for (const word of words) {
      const candidate = part ? `${part} ${word}` : word;

      if (candidate.length <= maxChars) {
        part = candidate;
      } else {
        if (part) chunks.push(part);
        part = word;
      }
    }

    if (part) current = part;
  }

  if (current) chunks.push(current);

  return chunks;
}
app.get("/tts-stream/:id", async (req, res) => {
  const sessionId = req.params.id;
  const text = ttsSessions.get(sessionId);

  if (!text) {
    return res.status(404).send("Voice session not found");
  }

  // استخدام الجلسة مرة واحدة فقط
  ttsSessions.delete(sessionId);

  const apiKey = process.env.FISH_AUDIO_API_KEY;
  const voiceId = process.env.FISH_AUDIO_VOICE_ID;

  if (!apiKey || !voiceId) {
    return res.status(500).send("Fish Audio settings are missing");
  }

  let fishSocket = null;
  let finished = false;

  const finishResponse = () => {
    if (finished) return;
    finished = true;

    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }

    if (fishSocket && fishSocket.readyState === WebSocket.OPEN) {
      fishSocket.close();
    }
  };

  const failResponse = (error) => {
    console.error("Fish live TTS error:", error.message || error);

    if (finished) return;
    finished = true;

    if (!res.headersSent) {
      res.status(502).send("Audio generation failed");
    } else if (!res.destroyed) {
      res.destroy(error);
    }

    if (fishSocket) {
      fishSocket.terminate();
    }
  };

  // إيقاف توليد الصوت إذا أغلق الهاتف الاتصال
  res.on("close", () => {
    if (!res.writableEnded && fishSocket) {
      fishSocket.terminate();
    }
  });

  try {
    const chunks = splitTextForSpeech(text, 220);

    if (!chunks.length) {
      return res.status(400).send("Empty speech text");
    }

    console.log(
      `Starting Fish Audio live stream: ${chunks.length} chunks`
    );

    fishSocket = new WebSocket(
      "wss://api.fish.audio/v1/tts/live",
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          model: "s3-pro-free"
        }
      }
    );

    fishSocket.binaryType = "arraybuffer";

    const timeout = setTimeout(() => {
      failResponse(new Error("Fish Audio live timeout"));
    }, 120000);

    fishSocket.on("open", () => {
      try {
        // بدء جلسة الصوت
        fishSocket.send(encode({
          event: "start",
          request: {
            text: "",
            reference_id: voiceId,
            format: "mp3"
          }
        }));

        // إرسال النص على مقاطع
        for (const chunk of chunks) {
          fishSocket.send(encode({
            event: "text",
            text: chunk
          }));
        }

        // إنهاء إرسال النص
        fishSocket.send(encode({
          event: "stop"
        }));

        res.set({
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no"
        });

        res.flushHeaders();

      } catch (error) {
        clearTimeout(timeout);
        failResponse(error);
      }
    });

    fishSocket.on("message", (data) => {
      try {
        const event = decode(
          Buffer.isBuffer(data)
            ? data
            : Buffer.from(data)
        );

        if (event.event === "audio" && event.audio) {
          const audioBuffer = Buffer.from(event.audio);

          if (!finished && !res.destroyed) {
            res.write(audioBuffer);
          }
        }

        if (event.event === "finish") {
          clearTimeout(timeout);
          finishResponse();
          console.log("Sara live voice completed");
        }

        if (event.event === "error") {
          clearTimeout(timeout);
          failResponse(
            new Error(event.message || "Fish Audio returned an error")
          );
        }

      } catch (error) {
        clearTimeout(timeout);
        failResponse(error);
      }
    });

    fishSocket.on("error", (error) => {
      clearTimeout(timeout);
      failResponse(error);
    });

    fishSocket.on("close", () => {
      clearTimeout(timeout);

      if (!finished) {
        finishResponse();
      }
    });

  } catch (error) {
    failResponse(error);
  }
});

// ======================================
// Original TTS route (kept for compatibility)
// ======================================

app.post("/tts", async (req, res) => {
  try {
    const apiKey = process.env.FISH_AUDIO_API_KEY;
    const voiceId = process.env.FISH_AUDIO_VOICE_ID;
    const text = req.body?.text;

    if (!apiKey || !voiceId) {
      return res.status(500).json({
        success: false,
        error: "Fish Audio settings are missing"
      });
    }

    if (
      !text ||
      typeof text !== "string" ||
      !text.trim()
    ) {
      return res.status(400).json({
        success: false,
        error: "Please send valid text"
      });
    }

    const response = await fetch(
      "https://api.fish.audio/v1/tts",
      {
        method: "POST",

        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "model": "s3-pro-free"
        },

        body: JSON.stringify({
          text: text.trim(),
          reference_id: voiceId,
          format: "mp3"
        })
      }
    );

    if (!response.ok) {
      const errorText = await response.text();

      console.error("Fish Audio error:", errorText);

      return res.status(response.status).json({
        success: false,
        error: "Fish Audio request failed"
      });
    }

    const audio = Buffer.from(
      await response.arrayBuffer()
    );

    res.set("Content-Type", "audio/mpeg");
    res.send(audio);

  } catch (error) {
    console.error("TTS error:", error.message);

    return res.status(500).json({
      success: false,
      error: "تعذر إنشاء الصوت"
    });
  }
});

// ======================================
// Start server
// ======================================

server.listen(PORT, () => {
  console.log(
    `QAMBOUZ AI PRO running on port ${PORT}`
  );
});
