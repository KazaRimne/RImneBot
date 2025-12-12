import discord
from discord import app_commands  
from discord import Intents, Client
from discord.ext import commands 
import asyncio
import threading
import requests
from flask import Flask, redirect, request, make_response
import requests
from discord import Client, Intents

DISCORD_CLIENT_ID=""
DISCORD_CLIENT_SECRET=""
DISCORD_REDIRECT_URI=""
DISCORD_TOKEN=""
GUILD_ID = ""

ROLE_MAP = {

}
user_tokens = {}

# ------------------ Discord Bot ------------------
intents = Intents.default()
intents.members = True
bot = Client(intents=intents)

@bot.event
async def on_ready():
    print(f"✅ Bot 已登入: {bot.user}")
    # 啟動同步所有成員 Linked Role
    asyncio.create_task(sync_all_members())

# ------------------ Flask ------------------
app = Flask(__name__)

def generate_state():
    return secrets.token_hex(16)

@app.route("/")
def index():
    return "Flask Server 運行中！"

@app.route("/login")
def login():
    state = generate_state()
    resp = make_response(redirect(
        f"https://discord.com/api/oauth2/authorize?client_id={DISCORD_CLIENT_ID}"
        f"&redirect_uri={DISCORD_REDIRECT_URI}"
        "&response_type=code&scope=role_connections.write%20identify"
        f"&state={state}"
    ))
    resp.set_cookie("oauth_state", state, max_age=300, httponly=True)
    return resp

@app.route("/discord-oauth-callback")
def callback():
    code = request.args.get("code")
    state = request.args.get("state")
    if state != request.cookies.get("oauth_state"):
        return "Invalid state", 403

    # 取得使用者 Access Token
    data = {
        "client_id": DISCORD_CLIENT_ID,
        "client_secret": DISCORD_CLIENT_SECRET,
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": DISCORD_REDIRECT_URI
    }
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    token_resp = requests.post("https://discord.com/api/oauth2/token", data=data, headers=headers)
    tokens = token_resp.json()

    access_token = tokens.get("access_token")
    if not access_token:
        return f"取得 Access Token 失敗: {tokens}"

    # 取得使用者 ID
    user_info = requests.get(
        "https://discord.com/api/users/@me",
        headers={"Authorization": f"Bearer {access_token}"}
    )
    user_id = user_info.json()["id"]
    user_tokens[user_id] = access_token

    # 取得使用者在指定伺服器的身分組
    guild = bot.get_guild(int(GUILD_ID))
    if guild is None:
        return f"Bot 未加入指定伺服器: {GUILD_ID}"

    member = guild.get_member(int(user_id))
    if member is None:
        return f"使用者 {user_id} 不在伺服器 {GUILD_ID} 中"

    roles = [str(role.id) for role in member.roles]
    update_linked_role(user_id, access_token, roles)

    return f"授權成功！使用者 ID: {user_id}，Linked Role 已更新。"

# ------------------ 註冊 Metadata ------------------
def register_metadata():
    url = f"https://discord.com/api/v10/applications/{DISCORD_CLIENT_ID}/role-connections/metadata"
    headers = {
        "Authorization": f"Bot {DISCORD_TOKEN}",
        "Content-Type": "application/json"
    }
    metadata = [
        {"key": "", "name": "", "description": "", "type": 3},
    ]
    resp = requests.put(url, headers=headers, json=metadata)
    print("Metadata 註冊狀態:", resp.status_code)
    print(resp.text)

# ------------------ 更新 Linked Role ------------------
def update_linked_role(user_id, access_token, roles):
    metadata_update = {}
    for source_role, target_key in ROLE_MAP.items():
        connected = str(source_role) in [str(r) for r in roles]
        metadata_update[target_key] = 1 if connected else 0

    body = {
        "platform_name": "MyApp",
        "platform_username": "Unknown",
        "platform_id": user_id,
        "metadata": metadata_update
    }

    resp = requests.put(
        f"https://discord.com/api/v10/users/@me/applications/{DISCORD_CLIENT_ID}/role-connection",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json"
        },
        json=body
    )
    print(f"使用者 {user_id} Linked Role 更新狀態:", resp.status_code, resp.text)

# ------------------ 同步所有成員 ------------------
async def sync_all_members():
    await bot.wait_until_ready()
    guild = bot.get_guild(int(GUILD_ID))
    if guild is None:
        print("Bot 未加入指定伺服器")
        return

    for member in guild.members:
        user_id = str(member.id)
        access_token = user_tokens.get(user_id)
        if not access_token:
            print(f"{user_id} 尚未授權 OAuth2，跳過同步")
            continue
        roles = [str(role.id) for role in member.roles]
        update_linked_role(user_id, access_token, roles)
        await asyncio.sleep(0.5)  # 避免 API 過多請求被拒

# ------------------ 啟動 ------------------
async def main():
    bot_task = asyncio.create_task(bot.start(DISCORD_TOKEN))
    from hypercorn.asyncio import serve
    from hypercorn.config import Config
    config = Config()
    config.bind = ["0.0.0.0:5000"]
    await serve(app, config)

if __name__ == "__main__":
    register_metadata()
    asyncio.run(main())