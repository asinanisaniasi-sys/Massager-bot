# Saidul Messenger Inbox & Group Bot (`sahu-fca` + Gemini)

**Saidul** নির্মিত একটি **Facebook Messenger Inbox & Group Bot**। এটি ব্যক্তিগত (১-অন-১) ইনবক্স এবং গ্রুপ চ্যাটে আসা টেক্সট মেসেজের উত্তর **Gemini API** থেকে সংগ্রহ করে **বাংলায়** পাঠায়।

---

## প্রধান ফিচারসমূহ

1. **ইনবক্স ও গ্রুপ সাপোর্ট**: ব্যক্তিগত (১-অন-১) ইনবক্স এবং Messenger গ্রুপ চ্যাট—উভয় জায়গায় আসা টেক্সট মেসেজের উত্তর দেয় (`allowInbox` ও `allowGroup` কনফিগারেশন বা `ALLOW_INBOX`/`ALLOW_GROUP` দিয়ে আলাদাভাবে অন/অফ করা যায়)।
   - *নোট:* নতুন Facebook অ্যাকাউন্টের ১-অন-১ ইনবক্স চ্যাট অনেক সময় **End-to-End Encrypted (E2EE)** থাকে, যা `sahu-fca` পড়তে পারে না; তবে সাধারণ (নন-E2EE) গ্রুপ চ্যাটগুলোতে `sahu-fca` স্বাভাবিকভাবে মেসেজ পায় ও উত্তর দেয়।
2. **`sahu-fca` ইন্টিগ্রেশন**: Messenger সংযোগ, রিয়েল-টাইম MQTT লিসেনার এবং অটো-রিকানেকশনের জন্য `sahu-fca` ব্যবহার করে।
3. **Lemur Browser `appstate` সাপোর্ট**: Lemur Browser-এর বিশ্বস্ত extension (যেমন: C3C FBState Utility বা Cookie-Editor) থেকে export করা FCA-compatible `appstate.json` (`{ key, value }` বা `{ name, value }` বা `{ cookies: [...] }` ফরম্যাট) দিয়ে লগইন করে।
4. **Gemini API ও মডেল কনফিগারেশন**:
   - ডিফল্ট মডেল: `gemini-3.5-flash-lite`
   - প্রয়োজনে `GEMINI_MODEL` environment variable দিয়ে যেকোনো Gemini model ID সেট করা যায়।
5. **সবসময় বাংলায় উত্তর ও অনিশ্চয়তা প্রকাশ**: ব্যবহারকারী যে ভাষাতেই প্রশ্ন করুক না কেন, Gemini-কে সবসময় প্রাঞ্জল বাংলায় উত্তর দিতে এবং নিশ্চিত না হলে তা স্পষ্টভাবে জানাতে নির্দেশ দেওয়া আছে।
6. **ফিল্টারিং ও ক্রমানুসারে উত্তর**:
   - বটের নিজের পাঠানো মেসেজ উপেক্ষা করে (`selfListen: false` + `senderID === botUserID` চেক)।
   - ডুপ্লিকেট `messageID` ও ফাঁকা/শুধু-অ্যাটাচমেন্ট মেসেজ উপেক্ষা করে।
   - একই ইনবক্সে একাধিক মেসেজ এলে প্রতিটি ইনবক্সের জন্য আলাদা FIFO queue ব্যবহার করে ক্রমানুসারে উত্তর দেয়।
7. **বাংলা Error Fallback**: Gemini API ব্যর্থ হলে বা টাইমআউট হলে বাংলায় একটি সহজ error message পাঠায়।
8. **সিকিউরিটি ও Secret Redaction**: `GEMINI_API_KEY` বা Facebook `appstate` কখনো কোডে hardcode বা Git-এ commit করা হয় না এবং লগার স্বয়ংক্রিয়ভাবে গোপন তথ্য `[REDACTED]` করে।

---

## প্রজেক্ট স্ট্রাকচার

```text
.
├── .github/workflows/main.yml          # Offline CI test ও GitHub Secrets-সহ manual bot workflow
├── includes/
│   ├── handle/
│   │   └── handleInboxMessage.js       # ইনবক্স ফিল্টার, ডুপ্লিকেট চেক, FIFO queue ও Gemini reply
│   ├── login/
│   │   ├── appState.js                 # Lemur/FCA appstate লোডার, নরমালাইজার ও ভ্যালিডেটর
│   │   ├── fcaAdapter.js               # sahu-fca API নর্মালাইজার
│   │   ├── login.js                    # sahu-fca লগইন, সেশন ভ্যালিডেশন ও রিকানেকশন
│   │   ├── loginMonitor.js             # MQTT কানেকশন ও হার্টবিট মনিটর
│   │   └── loginValidator.js           # Fatal/Transient এরর ক্লাসিফায়ার
│   ├── services/
│   │   └── gemini.js                   # Gemini REST API ক্লায়েন্ট (ডিফল্ট: gemini-3.5-flash-lite)
│   └── listen.js                       # ইভেন্ট ডিডুপ্লিকেশন ও মেসেজ রাউটিং
├── utils/
│   ├── console.js                      # Asia/Dhaka সময়সহ ইনবক্স মেসেজ লগার
│   └── log.js                          # Secret redaction-সহ কনসোল লগার
├── test/                               # Node 22 built-in offline unit tests
├── .env.example                        # Environment variable টেমপ্লেট
├── .gitignore                          # appstate.json, .env, config.json ইত্যাদি বাদ রাখে
├── appstate.example.json               # নিরাপদ appstate টেমপ্লেট (এতে আসল কুকি দেবেন না)
├── config.example.json                 # নিরাপদ ডিফল্ট কনফিগারেশন উদাহরণ
├── Main.js                             # মূল বট এন্ট্রিপয়েন্ট
├── Saidul.js                           # Main.js প্রসেস সুপারভাইজার/লঞ্চার
└── package.json
```

---

## Node.js 22 দিয়ে চালানোর সম্পূর্ণ নির্দেশনা

### ১. পূর্বশর্ত
- **Node.js 22.x** এবং **npm >= 10** ইনস্টল থাকতে হবে:
  ```bash
  node -v   # v22.x.x দেখাতে হবে
  npm -v    # >= 10.x.x
  ```
- একটি **Gemini API Key** ([Google AI Studio](https://aistudio.google.com/) থেকে সংগৃহীত)।
- একটি Facebook অ্যাকাউন্টের **FCA-compatible `appstate.json`**।

### ২. রিপোজিটরি ক্লোন ও ডিপেন্ডেন্সি ইনস্টল
```bash
git clone <your-repo-url>
cd Massager-bot
npm install
```

### ৩. Environment Variable সেটআপ
`.env.example` কপি করে `.env` ফাইল তৈরি করুন (`.env` Git-ignored থাকবে):
```bash
cp .env.example .env
```
`.env` ফাইলে আপনার মান বসান:
```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
APPSTATE_PATH=appstate.json
```
*(বিকল্পভাবে `appstate.json` ফাইলের পরিবর্তে সরাসরি `APPSTATE` environment variable-এ JSON বা Base64-encoded JSON দিতে পারেন।)*

*(ঐচ্ছিক)* চাইলে `config.example.json` কপি করে `config.json` তৈরি করে typing indicator বা reconnect অপশন কাস্টমাইজ করতে পারেন (`config.json`-ও Git-ignored)।

### ৪. অফলাইন টেস্ট ও সিনট্যাক্স যাচাই
কোনো Facebook বা Gemini কানেকশন ছাড়াই কোড ও লজিক পরীক্ষা করতে:
```bash
npm run check
npm test
```

### ৫. বট চালু করা
```bash
npm start
```
অথবা সরাসরি:
```bash
node Saidul.js
```
*(একক প্রসেস হিসেবে চালাতে চাইলে `node Main.js` ব্যবহার করতে পারেন।)*

---

## Lemur Browser Extension থেকে `appstate.json` সেটআপ

1. Android ফোনে **Lemur Browser** ইনস্টল করুন এবং Chrome Web Store চালু করুন।
2. **বিশ্বস্ত ও যাচাইকৃত extension** ইনস্টল করুন — যেমন:
   - **C3C FBState Utility** (সরাসরি FCA-compatible `{ key, value }` JSON export করে), অথবা
   - **Cookie-Editor** (JSON ফরম্যাটে `{ name, value }` export করে — এই বট উভয় ফরম্যাট স্বয়ংক্রিয়ভাবে গ্রহণ করে)।
3. Lemur Browser-এ Facebook (`https://www.facebook.com`)-এ আপনার বট অ্যাকাউন্টে লগইন করুন।
4. Extension ওপেন করে **Export / Copy JSON** নির্বাচন করুন। নিশ্চিত করুন এক্সপোর্ট করা JSON অ্যারেতে অন্তত **`c_user`** এবং **`xs`** কুকি রয়েছে।
5. প্রজেক্টের রুট ডিরেক্টরিতে `appstate.example.json` দেখে `appstate.json` নামে ফাইল তৈরি করে ওই JSON পেস্ট করুন (অথবা GitHub Actions-এর জন্য `APPSTATE` Secret-এ রাখুন)। **কখনোই আসল `appstate.json` GitHub-এ upload বা commit করবেন না।**
6. নিশ্চিত করুন `appstate.json` ফাইলের পারমিশন সীমিত (`chmod 600 appstate.json`) এবং এটি `.gitignore`-এ আছে।

---

## GitHub Actions ও GitHub Secrets সেটআপ

`.github/workflows/main.yml` দুটি জব চালায়:
- **`test`**: প্রতিটি `push` এবং `pull_request`-এ Node.js 22-তে সিনট্যাক্স চেক ও অফলাইন ইউনিট টেস্ট চালায় (কোনো Secret প্রয়োজন হয় না)।
- **`run-bot`**: শুধুমাত্র `workflow_dispatch` (Manual run) করলে বট চালু করে।

বট চালাতে GitHub রিপোজিটরির **Settings → Secrets and variables → Actions → Repository secrets**-এ নিচের Secret-গুলো যোগ করুন:
- `GEMINI_API_KEY`: আপনার Google Gemini API key।
- `APPSTATE` *(অথবা `APPSTATE_BASE64`)*: আপনার `appstate.json` ফাইলের সম্পূর্ণ JSON কনটেন্ট (অথবা Base64-encoded JSON)।
- *(ঐচ্ছিক Variable/Input)* `GEMINI_MODEL`: ডিফল্ট `gemini-3.5-flash-lite` পরিবর্তন করতে চাইলে।

> ওয়ার্কফ্লো কখনো `$GEMINI_API_KEY` বা `$APPSTATE` echo বা print করে না, এবং `utils/log.js` লগে কোনো token/cookie এলে তা `[REDACTED]` দিয়ে ঢেকে দেয়।

---

## নিরাপত্তা সতর্কতা

- **কখনোই Credential Commit করবেন না**: `appstate.json`, `.env`, `config.json` বা `GEMINI_API_KEY` কখনো Git-এ commit বা public-এ শেয়ার করবেন না।
- **Extension সতর্কতা**: শুধুমাত্র বিশ্বস্ত ও ওপেন-সোর্স/সুপরিচিত extension ব্যবহার করুন। সন্দেহজনক extension আপনার Facebook session (`c_user`, `xs`) চুরি করতে পারে।
- **Unofficial API ঝুঁকি**: `sahu-fca` একটি unofficial Facebook Chat API। অতিরিক্ত রিকোয়েস্ট বা অস্বাভাবিক লগইনে Facebook অ্যাকাউন্টে checkpoint বা সাময়িক লক আসতে পারে—তাই ব্যক্তিগত প্রধান অ্যাকাউন্টের বদলে আলাদা/ডেডিকেটেড অ্যাকাউন্ট ব্যবহার করাই নিরাপদ।
- **একটি Session বজায় রাখুন**: একই `appstate` দিয়ে একসাথে একাধিক জায়গা (যেমন লোকাল পিসি + GitHub Actions) থেকে বট চালাবেন না; এতে সেশন conflict হতে পারে।
- **Key Leak হলেই বদলান**: কোনো কারণে `GEMINI_API_KEY` বা `appstate` প্রকাশ হয়ে গেলে সাথে সাথে Google AI Studio থেকে key revoke করুন এবং Facebook থেকে **Log out of all sessions** করুন।
