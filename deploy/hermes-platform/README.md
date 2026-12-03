# Адаптер Sombra для Hermes

Каталог `sombra-platform` содержит платформенный плагин. Настройте провайдера модели в Hermes. Совместимость проверена на ревизии `bf0203a794a07aac3ff764972ab9087baa4e4f4e` (версия шлюза `0.21.5`).

В редакторе личных стикерпаков модель получает инструкции из [sticker-workspace.md](sombra-platform/sticker-workspace.md). [sticker_workspace.py](sombra-platform/sticker_workspace.py) описывает доступные ей инструменты, а [public_runner.py](sombra-platform/public_runner.py) выполняет запросы к настроенному провайдеру Codex и пишет техническую диагностику. При ручной установке скопируйте весь каталог плагина вместе с инструкциями.

Добавьте эти настройки в основной `config.yaml` Hermes, сохранив настройки провайдера:

```yaml
plugins:
  enabled: [sombra-platform]
platforms:
  sombra:
    enabled: true
gateway:
  multiplex_profiles: true
  profile_routes:
    - name: sombra-platform
      platform: sombra
      profile: sombra
```

В конфигурации отдельного профиля `sombra` включите тот же плагин и отключите запуск транспортов. Настройте модель в профиле. Файл `SOUL.example.md` можно использовать как исходный `SOUL.md` профиля.

Пример окружения службы Hermes:

```dotenv
SOMBRA_MODE=shared_host
SOMBRA_SHARED_HOST_ACK=I_ACCEPT_SHARED_HOST_FULL_TOOLS
SOMBRA_API_URL=https://chat.example.org/api
SOMBRA_STATE_DIR=/var/lib/sombra-hermes-platform
SOMBRA_TOKEN_FILE=/etc/sombra-hermes/bot.env
SOMBRA_PROFILE=sombra
SOMBRA_PROFILE_ROOT=/srv/hermes/.hermes/profiles/sombra
SOMBRA_SOUL_FILE=/srv/hermes/.hermes/profiles/sombra/SOUL.md
SOMBRA_LEGACY_STATE_DIR=/var/lib/sombra-hermes
```

Замените адрес и пути на свои. Создайте оба каталога состояния с правами `0700` для пользователя Hermes. Файл токена должен содержать одну строку вида `SOMBRA_BOT_TOKEN=ваш_токен`. Режим `shared_host` даёт доверенным инструментам права системного пользователя Hermes. Для выделенной установки запускайте Hermes от отдельного пользователя и храните там только данные этой установки.

Для проверки откройте статус шлюза Hermes и отправьте боту `/help` в личке. Для комнатного режима включите настройку в приложении и запросите разбор из закрытой истории группы.
