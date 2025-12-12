import * as dotenv from "dotenv";
import crypto from "crypto";
import fetch from "node-fetch";
import express from "express";
import cookieParser from "cookie-parser";
import config from "./config.js";
import { Client, GatewayIntentBits } from "discord.js";
import * as discord from "./discord.js";
import * as storage from "./storage.js";


dotenv.config();

const DISCORD_CLIENT_ID = "";
const DISCORD_CLIENT_SECRET = "";
const DISCORD_TOKEN = "";
const GUILD_ID = "";
const DISCORD_REDIRECT_URI = "";


const userTokens = {};
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });



function generateState() {
    return Math.random().toString(36).substring(2, 15);
}

const app = express();
app.use(cookieParser());
app.use(express.json());

const ROLE_MAP = {
};

app.set('trust proxy', 1);
// ----------------- OAuth2 回呼 -----------------
app.get("/discord-oauth-callback", async (req, res) => {
    try {
        const { code, state } = req.query; // 從 Discord 拿到最新的 code

        if (!code) return res.status(400).send("缺少 code");

        // 1️⃣ 用 code 換取 access token
        const data = new URLSearchParams({
            client_id: DISCORD_CLIENT_ID,
            client_secret: DISCORD_CLIENT_SECRET,
            grant_type: "authorization_code",
            code, // 必須是剛拿到的最新 code
            redirect_uri: DISCORD_REDIRECT_URI,
        });

        const tokenResp = await fetch("https://discord.com/api/oauth2/token", {
            method: "POST",
            body: data,
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
        });

        const tokens = await tokenResp.json();
        console.log("Tokens:", tokens);

        if (!tokens.access_token) return res.status(500).send(tokens);

        const accessToken = tokens.access_token;

        // 2️⃣ 用 access token 拿使用者資料
        const userResp = await fetch("https://discord.com/api/users/@me", {
            headers: { Authorization: `Bearer ${accessToken}` },
        });

        const userData = await userResp.json();
        const userId = userData.id;

        // 3️⃣ 取得使用者在伺服器的角色
        const member = await client.guilds.cache.get(GUILD_ID).members.fetch(userId);
        const userRoles = member.roles.cache.map(r => r.id).filter(id => ROLE_MAP[id]);

        // 4️⃣ 存 access token（一定要在換完 token 之後）
        userTokens[userId] = accessToken;

        // 5️⃣ 更新 Linked Role
        await updateLinkedRole(userId, userRoles);

        res.send(`授權成功！使用者 ID: ${userId}，已更新 Linked Role`);
    } catch (e) {
        console.error("Discord OAuth 回呼發生錯誤:", e);
        res.status(500).send("發生錯誤");
    }
});
// ----------------- Metadata 註冊 -----------------
async function registerMetadata() {
    const url = `https://discord.com/api/v10/applications/${DISCORD_CLIENT_ID}/role-connections/metadata`;
    const headers = {
        Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
    };
    
    const uniqueKeys = [...new Set(Object.values(ROLE_MAP).map(id => `role_${id}`))];
    const metadata = uniqueKeys.map((key) => ({
        key,
        name: key,
        description: `Indicates if the user has the linked role ${key}`,
        type: 1,
    }));
    const resp = await fetch(url, { method: "PUT", headers, body: JSON.stringify(metadata) });

    try {
        const resp = await fetch(url, {
            method: "PUT",
            headers,
            body: JSON.stringify(metadata),
        });
        if ([200, 204].includes(resp.status)) {
            console.log("Metadata 註冊成功！");
        } else {
            console.log(`Metadata 註冊失敗: ${resp.status}`);
            console.log(await resp.text());
        }
    } catch (err) {
        console.error("註冊 Metadata 時發生錯誤:", err);
    }
}

// ----------------- 更新 Linked Role -----------------
async function updateLinkedRole(userId, userRoles) {
    const accessToken = userTokens[userId];
    if (!accessToken) {
        console.log(`用戶 ${userId} 沒有授權 OAuth2，跳過`);
        return;
    }

    // 建立 metadata payload
    const metadata = {};
    for (const [serverRoleId, linkedRoleId] of Object.entries(ROLE_MAP)) {
        // 如果使用者有伺服器角色，設定 1，否則 0
        metadata[linkedRoleId] = userRoles.includes(serverRoleId) ? 1 : 0;
    }

    const payload = {
        platform_name: "MyApp",
        platform_username: "Unknown",
        platform_id: userId,
        metadata,
    };

    const resp = await fetch(
        `https://discord.com/api/v10/users/@me/applications/${DISCORD_CLIENT_ID}/role-connection`,
        {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
        }
    );

    if (![200, 204].includes(resp.status)) {
        console.log(`更新 Linked Role 失敗: ${resp.status}`, await resp.text());
    } else {
        console.log(`已更新使用者 ${userId} 的已連接身分組`, metadata);
    }
}


app.get("/login", (req, res) => {
    const state = generateState();
    res.cookie("oauth_state", state, {
        maxAge: 5 * 60 * 1000,
        httpOnly: true,
        secure: true,
        sameSite: 'lax' 
    });

    const params = new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        redirect_uri: "https://cosmographical-applicatorily-akiko.ngrok-free.dev/discord-oauth-callback",
        response_type: "code",
        scope: "identify role_connections.write",
        state,
    });

    res.redirect(`https://discord.com/api/oauth2/authorize?${params.toString()}`);
});
// ----------------- 啟動 server -----------------
const PORT = 3000;
app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`先用本地網址測試，啟動 ngrok 後可修改 DISCORD_REDIRECT_URI`);
});

client.on("clientReady", async () => {
    console.log(`Bot 已上線: ${client.user.tag}`);
    // await registerMetadata(); // 若有註冊 Metadata 函式
});

client.on("guildMemberUpdate", async (oldMember, newMember) => {
    // 你的角色變化檢測邏輯
});

// Express Server
app.get("/", (req, res) => res.send("Server is alive!"));
// 保持 Node 進程活著
setInterval(() => { }, 1000);

client.login(DISCORD_TOKEN)
    .then(() => console.log(`Bot 已登入: ${client.user.tag}`))
    .catch(console.error);