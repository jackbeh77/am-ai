// ============================================
// AM AI - 前端（支持上下文记忆 + 本地保存 + 逐字显示）
// ============================================

const chatBox = document.getElementById("chat");
const inputBox = document.getElementById("input");
const sendBtn = document.getElementById("send");

// 中间人的地址：用当前网页的地址，自动拼出中间人的地址
const API_URL = "http://" + window.location.hostname + ":3000/api/chat";

// 浏览器本地存储用的"抽屉名字"
const STORAGE_KEY = "am-ai-chat-history";

// 对话历史：形如 [{ role: "user", text: "你好" }, { role: "assistant", text: "你好呀" }]
// 这个数组是"记忆"的核心，每次请求都会把它整个发过去
let history = [];

// 是否正在等 AI 回答
let isWaiting = false;


// ---------- 一、本地存储：刷新不丢对话 ----------

// 把历史存进浏览器
function saveHistory() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
  } catch (e) {
    // 存不进去就算了，不影响使用（比如浏览器隐私模式）
    console.warn("保存对话失败：", e.message);
  }
}

// 从浏览器读出历史
function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}


// ---------- 二、界面：往聊天区贴消息 ----------

// 贴一条消息，返回文字容器（方便后面改内容）
function addMessage(who, message) {
  const bubble = document.createElement("div");
  bubble.className = "bubble " + who;

  if (who === "bot") {
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = "AM";
    bubble.appendChild(avatar);
  }

  const text = document.createElement("div");
  text.className = "text";
  text.textContent = message;
  bubble.appendChild(text);

  chatBox.appendChild(bubble);
  scrollToBottom();

  return text;
}

// 滚到底部
function scrollToBottom() {
  chatBox.scrollTop = chatBox.scrollHeight;
}


// ---------- 三、逐字显示效果 ----------

// 把一段文字，一个字一个字地"挤"到元素里
// 返回一个 Promise，全部显示完了才算完成
function typeText(element, fullText) {
  return new Promise(function (resolve) {
    // 如果内容很短，就直接显示，不做动画
    if (fullText.length <= 6) {
      element.textContent = fullText;
      scrollToBottom();
      resolve();
      return;
    }

    let index = 0;
    // 每 18 毫秒显示一个字，看起来像在打字
    const timer = setInterval(function () {
      index++;
      element.textContent = fullText.slice(0, index);
      scrollToBottom();

      if (index >= fullText.length) {
        clearInterval(timer);
        resolve();
      }
    }, 18);
  });
}


// ---------- 四、核心：发送并等待回答 ----------

async function handleSend() {
  const message = inputBox.value;

  if (message.trim() === "") return;
  if (isWaiting) return;

  // 1. 显示用户说的话
  addMessage("user", message);
  inputBox.value = "";

  // 2. 把用户这句话记进历史
  history.push({ role: "user", text: message });
  saveHistory();

  // 3. 显示"正在思考"
  const thinkingText = addMessage("bot", "正在思考…");

  // 4. 锁定，防止重复发送
  isWaiting = true;
  sendBtn.disabled = true;

  try {
    // 5. 把整个历史发给中间人（这就是"记住上下文"的关键）
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history }),
    });

    const data = await response.json();

    // 6. 出错处理
    if (!response.ok) {
      thinkingText.textContent = "出错了：" + (data.error || "未知错误");
      thinkingText.classList.add("error");
      return;
    }

    // 7. 成功：先清空"正在思考"，再逐字显示回答
    thinkingText.textContent = "";
    await typeText(thinkingText, data.reply);

    // 8. 把 AI 的回答记进历史
    history.push({ role: "assistant", text: data.reply });
    saveHistory();

  } catch (error) {
    thinkingText.textContent =
      "连接不上 AI。请检查：\n1. 中间人是否在运行\n2. 手机和电脑是否在同一个 Wi-Fi\n\n错误详情：" +
      error.message;
    thinkingText.classList.add("error");
  } finally {
    isWaiting = false;
    sendBtn.disabled = false;
    scrollToBottom();
  }
}


// ---------- 五、恢复上次的对话 ----------

function restoreHistory() {
  history = loadHistory();

  // 如果没有历史，就显示一句欢迎语
  if (history.length === 0) {
    addMessage(
      "bot",
      "你好，我是 AM AI。我现在能记住我们说过的话了，你可以随便问我。"
    );
    return;
  }

  // 把历史一条条重新贴回屏幕
  history.forEach(function (msg) {
    addMessage(msg.role === "assistant" ? "bot" : "user", msg.text);
  });
}


// ---------- 五之二、清空对话 ----------

function clearChat() {
  // 弹一个确认框，防止误触
  const ok = confirm("确定要清空所有对话吗？这个操作不能撤销。");
  if (!ok) return;

  // 清空内存里的历史
  history = [];

  // 清空浏览器里存的
  localStorage.removeItem(STORAGE_KEY);

  // 清空屏幕上的气泡
  chatBox.innerHTML = "";

  // 重新显示欢迎语
  addMessage(
    "bot",
    "对话已清空。我们可以重新开始，你想聊什么？"
  );

  inputBox.focus();
}


// ---------- 六、启动 ----------

sendBtn.addEventListener("click", handleSend);

inputBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") handleSend();
});

// 清空按钮
document.getElementById("clear").addEventListener("click", clearChat);

restoreHistory();
inputBox.focus();
