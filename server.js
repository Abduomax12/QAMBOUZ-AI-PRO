
require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const WebSocket = require("ws");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const MODEL = "gemini-3.8-flash";

app.use(cors());
app.use(express.json({ limit: "10mb" }));

// فحص حالة الخادم
app.get("/", (req, res) => {
  res.json({
    name: "QAMBOUZ AI PRO",
    status: "running",
    version: "2.0.0",
    ai: process.env.GEMINI_API_KEY ? "Gemini configured" : "Missing API key",
    features: [
      "AI Conversation",
      "Market Analysis",
      "Voice Assistant",
      "Telegram Publishing"
    ]
  });
});

// محادثة سارة باستخدام Gemini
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

    const response = await ai.models.generateContent({
      model: MODEL,
      contents: message,
      config: {
        systemInstruction:
          "أنت سارة، المساعدة الذكية في تطبيق QAMBOUZ AI PRO. " +
          "تحدثي بأسلوب طبيعي وودود وواضح. " +
          "أجيبي بلغة المستخدم. ساعديه في الأسئلة العامة والتقنية " +
          "وتحليل الأسواق. لا تختلقي أسعاراً أو بيانات سوق غير متوفرة."
      }
    });

    res.json({
      success: true,
      reply: response.text
    });

  } catch (error) {
    console.error("Gemini error:", error.message);

    res.status(500).json({
      success: false,
      error: "تعذر الحصول على رد من Gemini"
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
