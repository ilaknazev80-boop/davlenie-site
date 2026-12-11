# Дневник давления

Статический сайт. Данные лежат в файле `data.json` в отдельном **приватном** репозитории GitHub.

## 1. Два репозитория на GitHub

1. `davlenie-site` (код): загрузи сюда `index.html`, `style.css`, `app.js`, `README.md` в корень.
2. `davlenie-data` (данные): обязательно **Private**, при создании отметь **Add a README file**.
   Файл `data.json` сайт создаст сам после первой записи.

## 2. Токен GitHub

GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.

- Repository access: **Only select repositories** → `davlenie-data`
- Permissions → Repository permissions → **Contents: Read and write**
- Укажи срок действия. Когда он закончится, создай новый токен и вставь в настройки сайта.

Токен показывается один раз, скопируй его сразу.

## 3. Ключ Requesty

Зарегистрируйся на app.requesty.ai и создай ключ на странице API Keys (app.requesty.ai/api-keys). Он нужен только для вопросов к ИИ. Для бесплатных моделей карта не нужна.
Модель задаётся в `app.js` (`AI_MODEL`), список бесплатных есть в документации Requesty.

## 4. Render

New → **Static Site** → подключи репозиторий `davlenie-site`.

- Build Command: оставь пустым
- Publish Directory: `.`

## 5. Первый запуск

Открой адрес сайта, внизу в «Настройках» введи:

- репозиторий: `твой-логин/davlenie-data`
- токен GitHub
- ключ Requesty

Настройки сохраняются только в этом браузере. На другом устройстве их нужно ввести заново.

## Важно

- Никогда не вписывай токен и ключ в файлы репозитория.
- Не вводи их на чужих компьютерах.
- Удалённая запись остаётся в истории коммитов репозитория с данными.
