# Privacy Policy / Политика конфиденциальности
**Effective Date:** 25.12.2026 / **Дата вступления в силу:** 25.12.2026

---

## English Version

This Privacy Policy describes how the "МЭШ Помогатор" (hereinafter "Extension") handles your data.

**1. Data Collection and Usage**
The Extension **DOES NOT** collect, transmit, distribute, or sell any personal data, passwords, authentication tokens, or user analytics to the developer or any third-party servers. All data processing happens entirely locally on your device within the browser.

**2. Supported Domains and Use of Permissions (`webRequest`, `storage`)**
The Extension operates exclusively on official educational portal domains listed in `manifest.json` (including `school.mos.ru`, `*.mos.ru`, `authedu.mosreg.ru`, `*.mosreg.ru`, `myschool.edu.ru`, and supported regional clones such as `education.admoblkaluga.ru`, `ms-edu.tatar.ru`, `myschool.05edu.ru`, `myschool.72to.ru`, `school.yanao.ru`, `dnevnik.edu35.ru`, `dnevnik.edurb.ru`, `dnevnik.tvobr.ru`, `edu.mso51.ru`, and `karelia.minedu.ru`).

The Extension requires the `webRequest` permission strictly for technical operation:
- It inspects network request headers exclusively for requests to the supported educational portal APIs (`/api/*`) to read the `Authorization` header (Bearer token), `profile-id`, and `aid` (academic year ID), as well as the associated tab/project host context.
- These session values are stored **temporarily in the browser's RAM** (`chrome.storage.session`) and are automatically cleared when the tab or browser session is closed.
- They are used solely to perform authorized API requests back to the **same** official educational platform where the user is signed in, to provide the Extension's features (e.g., schedule loading and printing, marks analytics, checking external mark changes, student card display, attendance checks, automated "No Homework", and checking available MAX dialog links via the portal's own API).

**3. Local Data Storage (`chrome.storage.local`)**
To provide its features without repeated downloads, the Extension stores the following data **strictly locally on your device** in `chrome.storage.local`:
- User preferences and UI settings (e.g., extension toggle states, dark theme state, schedule compression, bell schedule settings, auto-grading thresholds).
- Active teacher profile identifiers and per-profile preferences (`activeTeacher`, `profiles`).
- Optionally cached local student rosters and school directory snapshots created explicitly by the teacher in the "My Students" / "All Students" tools (which may include student names, class, school contacts, SNILS, login, health group, and parent/representative contact information retrieved directly from the portal under the teacher's own permissions).
- Users can delete their cached local student databases at any time using the built-in delete button in the Extension UI or by clearing/removing the Extension.
- The developer has **no access** to any of this locally stored data.

**4. External Links**
- When available from the educational portal's own API (`/api/aupd/v2/external-partners/check-for-max-user`), the Extension may display an optional **"Написать в MAX"** (`max.ru`) link in student/parent cards. The lookup request is sent only to the official educational portal itself; navigating to `max.ru` happens only if the user explicitly clicks the link.
- The Extension does not send any personal data to `max.ru` or any other external service in the background.

**5. Third Parties**
We do not sell, trade, or otherwise transfer your information to outside parties.

**Contact**
If you have any questions regarding this Privacy Policy, you can contact the developer via GitHub Issues in the project repository.

---

## Русская Версия

Данная Политика конфиденциальности описывает, как расширение «МЭШ Помогатор» (далее «Расширение») работает с вашими данными.

**1. Сбор и использование данных**
Расширение **НЕ** собирает, не передаёт, не распространяет и не продаёт ваши персональные данные, пароли, токены авторизации или аналитику разработчику либо на сторонние серверы. Вся обработка данных происходит исключительно локально на вашем устройстве внутри браузера.

**2. Поддерживаемые домены и использование разрешений (`webRequest`, `storage`)**
Расширение работает исключительно на официальных доменах образовательных порталов, указанных в `manifest.json` (включая `school.mos.ru`, `*.mos.ru`, `authedu.mosreg.ru`, `*.mosreg.ru`, `myschool.edu.ru`, а также поддерживаемые региональные порталы: `education.admoblkaluga.ru`, `ms-edu.tatar.ru`, `myschool.05edu.ru`, `myschool.72to.ru`, `school.yanao.ru`, `dnevnik.edu35.ru`, `dnevnik.edurb.ru`, `dnevnik.tvobr.ru`, `edu.mso51.ru`, `karelia.minedu.ru`).

Разрешение `webRequest` требуется исключительно для технической работы:
- Расширение считывает заголовки сетевых запросов только к API поддерживаемых образовательных порталов (`/api/*`), чтобы получить `Authorization` (Bearer-токен), `profile-id` и `aid` (идентификатор учебного года), а также привязку к текущей вкладке/проекту.
- Эти данные сессии сохраняются **временно в оперативной памяти браузера** (`chrome.storage.session`) и автоматически удаляются при закрытии вкладки или браузера.
- Они используются только для выполнения необходимых API-запросов к **той же самой** официальной образовательной платформе, на которой авторизован пользователь (загрузка и печать расписания, аналитика оценок, проверка изменений оценок извне, карточка ученика, учёт отсутствующих на сегодня, массовая установка «Нет ДЗ», проверка наличия ссылок на диалог в MAX через API самого портала и др.).

**3. Локальное хранение данных (`chrome.storage.local`)**
Для работы функций расширения следующие данные сохраняются **строго локально на вашем устройстве** в `chrome.storage.local`:
- Пользовательские настройки (состояние тумблеров расширения и тёмной темы, сжатие расписания, параметры звонков, пороги автооценки ЦДЗ и т. п.).
- Данные активного профиля учителя и привязанные к нему настройки (`activeTeacher`, `profiles`).
- Локально сохраняемые по инициативе учителя базы учеников и справочники классов в модулях «Мои ученики» / «Данные всех учеников» (могут включать ФИО, класс, контакты, СНИЛС, логин, группу здоровья и контакты родителей/представителей, полученные напрямую с портала в рамках прав самого учителя).
- Пользователь может в любой момент удалить сохранённую локальную базу учеников встроенной кнопкой удаления в интерфейсе расширения либо удалив само расширение.
- Разработчик **не имеет доступа** к этим локальным данным.

**4. Внешние ссылки**
- Если API самого образовательного портала (`/api/aupd/v2/external-partners/check-for-max-user`) возвращает ссылку на профиль в мессенджере MAX, расширение отображает в карточках учеников и родителей кнопку **«Написать в MAX»** (`max.ru`). Запрос проверки отправляется исключительно к API самого образовательного портала; переход на `max.ru` происходит только при явном клике пользователя.
- В фоновом режиме расширение не отправляет никакие персональные данные на `max.ru` или иные сторонние сервисы.

**5. Передача третьим лицам**
Мы не продаём, не обмениваем и никаким иным образом не передаём вашу информацию третьим лицам.

**Контакты**
Если у вас есть вопросы по Политике конфиденциальности, вы можете связаться с разработчиком через создание Issue в репозитории проекта на GitHub.