
require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const WebSocket = require("ws");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;

// ترتيب نماذج Gemini
const MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];

app.use(cors());
app.use(express.json({ limit: "10mb" }));

// تأخير بسيط بين المحاولات
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// تحديد الأخطاء المؤقتة
function isTemporaryError(error) {
  const message = String(error.message || "");

  const status = Number(error.status || error.code);

  return (
    [408, 429, 500, 502, 503, 504].includes(status) ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(message)
  );
}

// فحص حالة الخادم
app.get("/", (req, res) => {
  res.json({
    name: "QAMBOUZ AI PRO",
    status: "running",
    version: "2.1.0",
    ai: process.env.GEMINI_API_KEY
      ? "Gemini configured"
      : "Missing API key",
    features: [
      "AI Conversation",
      "Automatic Gemini Fallback",
      "Market Analysis",
      "Voice Assistant",
      "Telegram Publishing"
    ]
  });
});

// محادثة سارة مع الانتقال التلقائي بين النماذج
app.post("/chat", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        error: "Gemini API key is missing"
      });
    }

    const message = req.body.message;

    if (!message || typeof message !== "string") {
      return res.status(400).json({
        success: false,
        error: "Please send a valid message"
      });
    }

    const { GoogleGenAI } = await import("@google/genai");

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    let lastError = null;

    for (const model of MODELS) {

      // محاولتان لكل نموذج عند حدوث خطأ مؤقت
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          console.log(
            `Trying Gemini model: ${model}, attempt: ${attempt}`
          );

          const response = await ai.models.generateContent({
            model: model,
            contents: message,
            config: {
              systemInstruction:
                "أنت سارة، المساعدة الذكية في تطبيق QAMBOUZ AI PRO. " +
                "تحدثي بأسلوب طبيعي وودود وواضح. " +
                "أجيبي بلغة المستخدم. ساعديه في الأسئلة العامة والتقنية " +
                "وتحليل الأسواق. لا تختلقي أسعاراً أو بيانات سوق غير متوفرة."
            }
          });

          if (!response.text) {
            throw new Error("Gemini returned an empty response");
          }

          console.log(`Gemini success using: ${model}`);

          return res.json({
            success: true,
            reply: response.text,
            model: model
          });

        } catch (error) {
          lastError = error;

          console.error(
            `Gemini error with ${model}:`,
            error.message
          );

          // لا ننتقل إلى نموذج آخر إذا كان الخطأ غير مؤقت
          if (!isTemporaryError(error)) {
            break;
          }

          if (attempt < 2) {
            await wait(1200);
          }
        }
      }

      console.log(`Moving to next Gemini model after: ${model}`);
    }

    console.error("All Gemini models failed:", lastError?.message);

    const temporary = lastError && isTemporaryError(lastError);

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

// اتصال WebSocket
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
});

// تحويل رد سارة إلى صوت باستخدام Fish Audio
app.post("/tts", async (req, res) => {
  try {
    const apiKey = process.env.FISH_AUDIO_API_KEY;
    const voiceId = process.env.FISH_AUDIO_VOICE_ID;
    const text = req.body.text;

    if (!apiKey || !voiceId) {
      return res.status(500).json({
        success: false,
        error: "Fish Audio settings are missing"
      });
    }

    if (!text || typeof text !== "string") {
      return res.status(400).json({
        success: false,
        error: "Please send valid text"
      });
    }

    const response = await fetch("https://api.fish.audio/v1/tts", {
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
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Fish Audio error:", errorText);

      return res.status(response.status).json({
        success: false,
        error: "Fish Audio request failed"
      });
    }

    const audio = Buffer.from(await response.arrayBuffer());

    res.set("Content-Type", "audio/mpeg");
    res.send(audio);

  } catch (error) {
    console.error("TTS error:", error.message);

    res.status(500).json({
      success: false,
      error: "تعذر إنشاء الصوت"
    });
  }
});

// تشغيل الخادم
server.listen(PORT, () => {
  console.log(`QAMBOUZ AI PRO running on port ${PORT}`);
});
