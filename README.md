<p align="center">
  <img src="docs/images/sombra-icon.png" width="80" height="80" alt="">
</p>

<h1 align="center">Sombra</h1>

<p align="center"><strong>Мессенджер для друзей, игровых компаний и небольших сообществ</strong></p>
<p align="center">Переписывайтесь, созванивайтесь и слушайте музыку вместе в голосовых комнатах.</p>

<p align="center">
  <a href="https://github.com/kviron/sombra/releases/latest"><img src="https://img.shields.io/badge/%D0%A1%D0%BA%D0%B0%D1%87%D0%B0%D1%82%D1%8C_%D0%B4%D0%BB%D1%8F-Windows%20x64-6941C6?style=for-the-badge" alt="Скачать Sombra для Windows x64"></a>
</p>

<p align="center">
  <a href="#установка">Как установить</a> ·
  <a href="#что-есть-в-sombra">Возможности</a> ·
  <a href="https://github.com/kviron/sombra/releases">Все выпуски</a>
</p>

<p align="center">
  <img src="docs/images/sombra-chat.png" width="1200" alt="Sombra в тёмной теме: группа «Полуночный клуб», текстовые и голосовые каналы, переписка с реакциями и вложением, список участников">
  <br>
  <sub>Тёмная тема с собственным фоном: демонстрационная группа «Полуночный клуб».</sub>
</p>

<p align="center">
  <img src="docs/images/sombra-light.png" width="430" alt="Sombra в светлой теме: группа «Полуночный клуб»">
  <img src="docs/images/sombra-voice.png" width="430" alt="Голосовая комната «Гостиная»: участники в комнате, кнопка «Присоединиться» и чат канала">
  <br>
  <sub>Светлая тема · Голосовая комната «Гостиная»</sub>
</p>

<p align="center">
  <img src="docs/images/sombra-appearance.png" width="430" alt="Настройки внешнего вида: тема, оформление, затемнение и размытие стекла, акцентный цвет">
  <img src="docs/images/sombra-profile.png" width="430" alt="Профиль пользователя с обложкой, статусом, описанием и общими группами">
  <br>
  <sub>Настройки внешнего вида · Профиль с обложкой</sub>
</p>

## Установка

| Что скачать | Для чего |
| --- | --- |
| [Установщик Windows x64 (.exe)](https://github.com/kviron/sombra/releases/download/v0.1.49/Sombra_0.1.49_x64-setup.exe) | Установить Sombra и начать общаться. |
| [Сервер для Linux x86-64 (.tar.gz)](https://github.com/kviron/sombra/releases/download/v0.1.49/Sombra_0.1.49_linux_x86_64.tar.gz) | Развернуть собственный сервер. [Инструкция](https://github.com/kviron/sombra/blob/v0.1.49/docs/SELF-HOSTING.md). |

Прямые ссылки в таблице ведут на v0.1.49. Свежий установщик `Sombra_…_x64-setup.exe` находится в разделе **Assets** на странице [последнего выпуска](https://github.com/kviron/sombra/releases/latest).

1. Запустите установщик и откройте Sombra.
2. Нажмите **Создать аккаунт** или войдите в существующий.
3. Начните личную переписку, создайте группу для друзей или вступите в готовую по приглашению. Чтобы поговорить, откройте голосовой канал группы или позвоните из переписки.

## Что есть в Sombra

- **Личные и групповые чаты.** Обменивайтесь сообщениями, файлами, голосовыми и стикерами. В группе можно выделить отдельные каналы для объявлений, игр или музыки.
- **Звонки и голосовые комнаты.** Созванивайтесь прямо из переписки или заходите в голосовой канал группы. Включайте камеру или делитесь экраном в голосовой комнате.
- **Музыка для всей комнаты.** Добавляйте треки в общую очередь, чтобы слушать их вместе, пока общаетесь.
- **Оформление под себя.** Меняйте тему, акцент и фон чата. Для профиля можно выбрать аватар, обложку и рамку.
- **Бот Сомбра.** Если бот подключён к каналу, ему можно написать прямо в чате. Он отвечает на вопросы и умеет отправлять GIF, клипы и мемы.

Если нашли проблему или хотите предложить улучшение, оставьте сообщение в [GitHub Issues](https://github.com/kviron/sombra/issues).

---

## Для разработчиков

Клиент использует Tauri 2, React и TypeScript. Сервер написан на Rust с axum и хранит данные в файловой базе.

### Структура

```
├─ src/                      фронтенд (React + TypeScript, Vite)
├─ src-tauri/                приложение Tauri
│  ├─ src/                   Rust-оболочка: команды, трей, уведомления, обновления
│  ├─ capabilities/          разрешения Tauri
│  ├─ icons/                 иконки приложения и установщика
│  ├─ build.rs               tauri-build + подготовка Windows-сборки
│  └─ tauri.conf.json        окно, updater, бандл
├─ crates/
│  ├─ sombra-core/           логика API: операции, база, диагностика
│  └─ sombra-server/         бинарник mines-server (сервер и обслуживание базы)
├─ deploy/                   systemd, nginx/Caddy, публикация обновлений
├─ docs/                     описание API, сервера, выпусков и функций
├─ scripts/                  хелпер потока музыки и вспомогательные скрипты
├─ design/                   макеты интерфейса
├─ public/                   статические файлы
└─ index.html                точка входа Vite
```

`src-tauri` и оба крейта — участники одного Cargo workspace; версия задаётся в корневом `Cargo.toml` (`[workspace.package]`).

### Требования

- Node.js 22 и npm (версия в CI)
- Rust (stable) и Cargo
- Windows: WebView2 (есть в Windows 11), для установщика — NSIS (Tauri скачает сам)
- Linux для сервера: Docker или Rust

### Разработка

```bash
npm ci

# API для разработки: Vite поднимает mines-server сам, но бинарник должен существовать
cargo build -p sombra-server

npm run dev          # только фронтенд на http://127.0.0.1:1420
npm run tauri:dev    # окно Tauri с фронтендом из Vite
```

`npm run dev` проксирует `/api` на `127.0.0.1:3847` и запускает `mines-server` при первом запросе (данные — в `./data`).

### Сборка и выпуск

```bash
npm run build                     # tsc + vite build → dist/
cargo build --release -p sombra-server   # сервер
npm run check:release             # версии, канал обновлений, публичный ключ, секреты
```

Выпуск делает CI: тег `vX.Y.Z` собирает подписанный NSIS, `latest.json` и публикует GitHub Release, откуда клиент и берёт обновления. Порядок и секреты — в [docs/UPDATES.md](docs/UPDATES.md). Локальный аварийный выпуск — `npm run release:windows`.

Сервер в Docker:

```bash
docker build --platform linux/amd64 --target server-export --output type=local,dest=server-release .
```

### Проверки

```bash
cargo test                        # тесты API и клиентской части
npm run test:updater              # состояние обновлений
npm run test:avatars              # кэш аватаров
npx tsc --noEmit                  # типы фронтенда
```

### Документация

- [docs/BACKEND.md](docs/BACKEND.md) — операции API и форматы данных
- [docs/SOMBRA-SERVER.md](docs/SOMBRA-SERVER.md) — рабочий сервер, что и где развёрнуто
- [docs/DEPLOY.md](docs/DEPLOY.md) — установка сервера
- [docs/UPDATES.md](docs/UPDATES.md) — подпись и канал обновлений
- [docs/FRONTEND.md](docs/FRONTEND.md) — структура фронтенда
- [AGENTS.md](AGENTS.md) — правила работы с репозиторием
