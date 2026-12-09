const prefix = "t_preference_";
const getSetting = key => localStorage.getItem(prefix + key);

const preferredTag = getSetting("tag");
const travellingTimeout = getSetting("timeout") || 1500;
const REQUEST_TIMEOUT = 10000;
const BACKUP_URL = "https://backup.api.travellings.cn/list.json";
const STATUS_URL = "https://status.travellings.cn/";

let apiUrl = "https://api.travellings.cn/random";
if (preferredTag) apiUrl += "?tag=" + preferredTag;

// fetch 包装：带超时控制，并用 AbortController 在超时后真正取消底层请求，
// 避免自动重试时累积大量未完成的 fetch 请求占用连接
const fetchWithTimeout = (url, timeoutMs = REQUEST_TIMEOUT) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { signal: controller.signal })
        .finally(() => clearTimeout(timer));
};

// 全部接口失败时保留当前跳转页，只在页面内显示常驻提示。
// 提示条继承宿主页面的文字与背景色，适配默认页、纯净页及深色模式。
const MAX_AUTO_RETRIES = 6;
let fatalAttempts = 0;

function buildFatalBanner() {
    const bodyStyle = getComputedStyle(document.body);
    const root = document.createElement("div");
    root.id = "travellings-fatal";
    root.setAttribute("role", "status");
    root.setAttribute("aria-live", "polite");
    root.style.cssText =
        "position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:9999;" +
        "display:flex;align-items:center;gap:.75rem;width:min(42rem,calc(100% - 2rem));" +
        "padding:.75rem 1rem;box-sizing:border-box;border:1px solid currentColor;border-radius:.5rem;" +
        "font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',system-ui,sans-serif;" +
        "box-shadow:0 4px 18px rgba(0,0,0,.16);";
    root.style.color = bodyStyle.color;
    root.style.backgroundColor = bodyStyle.backgroundColor === "rgba(0, 0, 0, 0)"
        ? "Canvas"
        : bodyStyle.backgroundColor;
    root.innerHTML =
        '<strong style="white-space:nowrap;">开往暂不可用</strong>' +
        '<span id="tf-msg" style="flex:1;"></span>' +
        '<a href="' + STATUS_URL + '" target="_blank" rel="noopener" ' +
            'style="color:inherit;white-space:nowrap;text-underline-offset:.2em;">查看状态</a>' +
        '<button id="tf-retry" type="button" ' +
            'style="display:none;padding:.35rem .7rem;border:1px solid currentColor;border-radius:.35rem;background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap;">重试</button>';

    const msg = root.querySelector("#tf-msg");
    const retry = root.querySelector("#tf-retry");
    retry.addEventListener("click", () => {
        fatalAttempts = 0;
        retry.style.display = "none";
        msg.textContent = "正在重试…";
        go();
    });
    return { root, msg, retry };
}

// 达到上限前提示自动重试，达到上限后保留提示并提供手动重试。
function showFatal(attempt = 1) {
    let refs = window.__tfRefs;
    if (!refs) {
        refs = buildFatalBanner();
        document.body.appendChild(refs.root);
        window.__tfRefs = refs;
    }
    const msg = refs.msg;
    const retry = refs.retry;
    if (attempt >= MAX_AUTO_RETRIES) {
        msg.textContent = "主接口与备份接口均不可用，请稍后重试。";
        retry.style.display = "inline-block";
    } else {
        msg.textContent = `主接口与备份接口均不可用，5 秒后自动重试（${attempt}/${MAX_AUTO_RETRIES}）。`;
        retry.style.display = "none";
    }
}

// 从友链列表里取一个随机站点并跳转；只选 status=RUN 的在线站点，避开死链
async function jumpFromList(data) {
    const all = (data && data.data) || [];
    const list = all.filter(s => s && s.status === "RUN" && s.url);
    if (!list.length) throw new Error("Empty list");
    const item = list[Math.floor(Math.random() * list.length)];
    location.href = item.url;
}

const go = async () => {
    try {
        // 1. 优先主接口
        try {
            let res = await fetchWithTimeout(apiUrl, REQUEST_TIMEOUT);
            if (!res.ok) throw new Error("HTTP Error");
            res = await res.json();
            if (!res.success) throw new Error("API Error");
            location.href = res.data[0].url;
            return;
        } catch (e) {
            console.warn("主接口不可用，尝试备份接口:", e);
        }
        // 2. 主接口失败，降级到备份接口（同样带超时保护）
        const res = await fetchWithTimeout(BACKUP_URL, REQUEST_TIMEOUT);
        if (!res.ok) throw new Error("Backup HTTP Error");
        await jumpFromList(await res.json());
    } catch (e) {
        // 3. 全部失败：展示兜底 UI，按上限自动重试，达到上限后停止转圈改提示手动重试
        console.error("开往失败:", e);
        fatalAttempts++;
        showFatal(fatalAttempts);
        if (fatalAttempts < MAX_AUTO_RETRIES) {
            setTimeout(go, 5000);
        }
    }
}

setTimeout(go, travellingTimeout);
