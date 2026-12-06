# План работ

| Этап | Status | Результат |
|---|---|---|
| M0 | done | Runtime, требования, регистрация в GitHub; workspace refresh pending |
| M1 | in_progress | Active HTML NO-GO; одобрен data-only; частичный тест, требуется real-origin gate |
| M2 | in_progress | Прототип локальной библиотеки в PR #1, не принят |
| M3 | todo | PWA, offline, scroll/session restore |
| M4 | todo | Backup, end-to-end тесты, публикация, приёмка Android |

## M1 — пересмотренные критерии (D-009)
- A: inert extraction одного versioned JSON, без подключения/выполнения оригинального HTML/CSS/JS. Проекция схемы, ограничения размера, hostile fixture, textContent. В dom-only проверено; real-origin CSP/сетевой тест pending.
- B: настоящий IndexedDB, отдельные progress keys для разных identity, reload после transaction completion, stale revision rejection, видимый failure. Memory provider test passed; real-origin pending.
- C: выбор раздела и спойлеров, восстановление при повторном открытии. Scroll/автоматический resume перенесены в M3; раздел проверен с memory provider, real-origin pending.
- D: тесты на отсутствие запросов при import/render, отсутствие исполняемой разметки/iframe, URL validation. No observed external requests в dom-only, ограничение среды; real-origin pending.
- E: задокументировать несовместимость HTML-only разделов и original JS/CSS, editor/search/старых progress exports, протестировать безопасные source links и фактическую schema v1. Частный образец проверен локально, в Git не публикуется.
- F: reproducible Chromium test (tests/test_data_only.py), real-origin test и независимое review; физический Android обязателен до релиза. GO только после подтверждения реального хранилища и security test.

## M2
CRUD, multi-file import, search/sort/rename/delete, title escaping, стабильный ID и hash, duplicate handling, обновление без потери state, отказ при исчезновении старых progress keys. Прототип готов; memory-provider test A/B, update, conflict by missing keys, rename, delete/cancel прошёл. Подтверждение на real IndexedDB и stale revisions требуется перед приёмкой. Открытые вопросы: перенос legacy progress export, сохранение HTML-only разделов и guide search.

## M3
Manifest, icons, SW scope/path, offline-ready, lifecycle, session restore (last guide, section, scroll, spoilers). Acceptance: после первой online загрузки offline reload + cold start, отсутствие исходного файла не мешает. Обновление app shell сохраняет IDB; ошибки хранилища не скрыты. Проверить persistent storage.
## M4
Versioned backup, конфликт/повреждённый архив, import round-trip, security regression, CI, Pages deployment по согласованию, физический Android Chrome (установка, offline, завершение процесса, повторный запуск, позиция, прогресс). Desktop smoke test. Не отмечать Android done без ручного подтверждения.
## Будущее
GitHubGuideProvider (только явно предназначенные для публикации гайды), другие источники, синхронизация прогресса — отдельные задачи после MVP.
