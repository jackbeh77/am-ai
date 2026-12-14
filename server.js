// ============================================================
// AM AI - 中间人服务器（后端）
// 作用：安全地保管 API 钥匙，替网页去联系 Gemini
// 网页本身永远看不到钥匙
// ============================================================

// ---------- 第一部分：准备工作 ----------

// dotenv 这个工具的作用：把 .env 文件里的内容读进来
// 读完之后，就可以用 process.env.GEMINI_API_KEY 拿到钥匙
import "dotenv/config";

// http 是 Node.js 自带的工具，用来创建服务器
import http from "node:http";

// 把钥匙拿出来，存进一个变量
const API_KEY = process.env.GEMINI_API_KEY;

// 如果没找到钥匙，就直接报错停下，避免后面莫名其妙的失败
if (!API_KEY) {
  console.error("❌ 没有找到 API 钥匙。请检查 .env 文件里是否有 GEMINI_API_KEY=...");
  process.exit(1);
}

// 服务器端口号。3000 是开发时最常用的端口
const PORT = 3000;

// 我们使用的 Gemini 模型名字
// flash-lite 是速度快、免费额度可用的版本
// 注意：模型名字会随 Google 更新而变化，如果报 404 错误，就看错误提示里的建议
const MODEL = "gemini-3.5-flash-lite";


// ---------- 第二部分：调用 Gemini 的函数 ----------

// 小工具：让程序暂停一段时间
// 参数 ms 是毫秒，1000 毫秒 = 1 秒
// 用法：await sleep(2000) 就是"等 2 秒"
function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

// 判断某个错误是不是"值得重试"的
// 503 表示服务器太忙，这种等一会儿再试通常就好了
function isRetryable(error) {
  const msg = String(error.message || "");
  return msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("high demand");
}

// 生成一段中文的"当前时间"文字，用来告诉 AI 今天是什么日子
// 为什么需要这个？因为 AI 本身不知道"现在"是几点，必须由我们告诉它
function getNowText() {
  const now = new Date();

  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

  const year = now.getFullYear();
  const month = now.getMonth() + 1; // getMonth() 返回 0~11，所以要 +1
  const day = now.getDate();
  const weekday = weekdays[now.getDay()];
  const hour = String(now.getHours()).padStart(2, "0");
  const minute = String(now.getMinutes()).padStart(2, "0");

  return year + "年" + month + "月" + day + "日 " + weekday + " " + hour + ":" + minute;
}

// 真正的"问一次 Gemini"（不含重试逻辑）
// 参数 history：一串消息，形如 [{ role: "user", text: "你好" }, { role: "assistant", text: "你好呀" }]
// 为什么传一串而不是一条？因为 AI 要看到前面的对话，才能接上话
async function askGeminiOnce(history) {
  // 拼出要请求的网址
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    MODEL +
    ":generateContent?key=" +
    API_KEY;

  // 把我们的消息格式，转换成 Gemini 要求的格式
  // 关键区别：Gemini 里 AI 的角色叫 "model"，我们叫 "assistant"，所以要翻译一下
  const contents = history.map(function (msg) {
    return {
      role: msg.role === "assistant" ? "model" : "user",
      parts: [{ text: msg.text }],
    };
  });

  // 用 fetch 把请求发出去
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      // 这里是"给 AI 的设定"，相当于告诉它该扮演什么角色
      systemInstruction: {
        parts: [
          {
            text:
              "你是 AM AI，一个友善、简洁的中文助手。回答要口语化、好懂，不要长篇大论。用户是编程新手。" +
              "\n\n当前时间：" +
              getNowText() +
              "\n如果用户问到现在的时间、日期、星期几，请直接使用上面这个时间回答。",
          },
        ],
      },
      // 这里是整段对话历史（不只是最后一句）
      contents: contents,
      // 生成参数
      generationConfig: {
        temperature: 0.8, // 0~2，越大越有创意，越小越稳定
        maxOutputTokens: 1024, // 最多生成多少字
      },
    }),
  });

  // 如果对方返回的不是成功状态（200），就把错误信息抛出来
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error("Gemini 返回错误：" + response.status + " " + errorText);
  }

  // 把返回的内容解析成 JSON
  const data = await response.json();

  // 从返回的数据里，一层层把 AI 的回答文字取出来
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;

  // 如果取不到，说明返回格式和我们预期不同
  if (!reply) {
    throw new Error("Gemini 返回了内容，但没有找到回答文字：" + JSON.stringify(data));
  }

  return reply;
}

// 带重试的版本：遇到 503 就等一会儿再试，最多试 3 次
async function askGemini(history) {
  const maxAttempts = 3;      // 最多尝试几次
  let lastError = null;       // 记住最后一次的错误

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // 尝试问一次
      return await askGeminiOnce(history);

    } catch (error) {
      lastError = error;

      // 如果这个错误不值得重试（比如钥匙错了），就直接抛出，不要浪费次数
      if (!isRetryable(error)) {
        throw error;
      }

      // 如果已经是最后一次尝试，就不再等了
      if (attempt === maxAttempts) {
        break;
      }

      // 等待时间：第 1 次失败等 2 秒，第 2 次失败等 4 秒
      const waitMs = 2000 * Math.pow(2, attempt - 1);
      console.log(
        "⏳ 第 " + attempt + " 次尝试遇到服务器繁忙，等 " + waitMs / 1000 + " 秒后重试…"
      );
      await sleep(waitMs);
    }
  }

  // 三次都失败了，抛出最后的错误
  throw new Error(
    "AI 服务器一直很忙，试了 " + maxAttempts + " 次都没成功。请稍后再试。（" + lastError.message + "）"
  );
}


// ---------- 第三部分：创建服务器 ----------

const server = http.createServer(async (req, res) => {
  // 允许跨域访问（CORS）
  // 因为网页在 8080 端口，中间人在 3000 端口，浏览器默认会拦这种"跨端口"请求
  // 这三行就是告诉浏览器"别拦，是自己人"
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  // 浏览器在正式发请求前，会先发一个 OPTIONS "试探请求"
  // 我们直接回 204（表示"可以，你继续"）
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // 只处理 /api/chat 这个地址
  if (req.url === "/api/chat" && req.method === "POST") {
    try {
      // 读取网页发过来的数据
      // 数据是一块块传过来的，所以要一段段收集起来
      let body = "";
      for await (const chunk of req) {
        body += chunk;
      }

      // 把收到的字符串转成对象，取出里面的 messages 字段
      // messages 是一个数组，形如 [{ role: "user", text: "你好" }, ...]
      const { messages } = JSON.parse(body);

      // 检查：必须是非空数组
      if (!Array.isArray(messages) || messages.length === 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "消息不能为空" }));
        return;
      }

      // 检查：最后一条必须是用户说的话
      const lastMessage = messages[messages.length - 1];
      if (!lastMessage.text || !lastMessage.text.trim()) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "消息不能为空" }));
        return;
      }

      // 只带最近 20 条，避免对话太长导致变慢、变贵
      const recentMessages = messages.slice(-20);

      // 真正去问 Gemini
      const reply = await askGemini(recentMessages);

      // 把回答送回网页
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ reply: reply }));

    } catch (error) {
      // 出错时，把错误信息送回网页，方便排查
      console.error("❌ 出错了：", error.message);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }

  // 其他地址一律返回 404（找不到）
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "没有这个地址" }));
});


// ---------- 第四部分：启动服务器 ----------

server.listen(PORT, () => {
  console.log("");
  console.log("✅ AM AI 中间人已启动");
  console.log("   地址：http://localhost:" + PORT);
  console.log("   模型：" + MODEL);
  console.log("   钥匙：" + API_KEY.slice(0, 8) + "..." + API_KEY.slice(-4));
  console.log("");
  console.log("   按 Control + C 可以停止");
  console.log("");
});
