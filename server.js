
require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const WebSocket = require("ws");
const crypto = require("crypto");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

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
    version: "2.3.0",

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
      "Streaming TTS",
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
// WebSocket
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

// إنشاء جلسة صوت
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

    const sessionId = crypto.randomUUID();

    ttsSessions.set(sessionId, text.trim());

    // حذف الجلسة بعد 3 دقائق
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

// بث صوت سارة مباشرة
app.get("/tts-stream/:id", async (req, res) => {
  const sessionId = req.params.id;
  const text = ttsSessions.get(sessionId);

  if (!text) {
    return res.status(404).send("Voice session not found");
  }

  // استخدام الجلسة مرة واحدة فقط
  ttsSessions.delete(sessionId);

  try {
    const apiKey = process.env.FISH_AUDIO_API_KEY;
    const voiceId = process.env.FISH_AUDIO_VOICE_ID;

    if (!apiKey || !voiceId) {
      return res.status(500).send("Fish Audio settings are missing");
    }

    console.log("Starting Sara voice stream");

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
          text: text,
          reference_id: voiceId,
          format: "mp3"
        })
      }
    );

    if (!response.ok || !response.body) {
      const errorText = await response.text();

      console.error("Fish Audio error:", errorText);

      throw new Error(
        `Fish Audio request failed: ${response.status}`
      );
    }

    res.set({
      "Content-Type": "audio/mpeg",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no"
    });

    res.flushHeaders();

    // تمرير الصوت مباشرة دون تخزين MP3 كاملاً
    await pipeline(
      Readable.fromWeb(response.body),
      res
    );

    console.log("Sara voice stream completed");

  } catch (error) {
    console.error("Streaming error:", error.message);

    if (!res.headersSent) {
      res.status(500).send("Audio generation failed");
    } else {
      res.destroy(error);
    }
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
