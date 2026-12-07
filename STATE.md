# Текущее состояние

## M4b — опубликовано, ожидается физическая приёмка

2026-12-07: владелец принял M4a и разрешил merge PR #3. M0–M4a завершены, физическая приёмка M4b впереди.

- PR #1 (M1/M2) слит `c92fa92c2a389da803f7c312115d05f43b0c1869`.
- PR #2 (M3) слит `5385b450333c8023abd92271cc1fa2a2770e9e09`.
- PR #3 (M4a) слит `d085462ad2adb12625b33977aa9dfc7ef25aa0ef`; reviewed head `abc66a64e55e7e9fe1074098c1aa8041c78700df`.
- [CI M4a](https://github.com/maxvfk/vn-guide-library/actions/runs/47842052034): success, 22/22 групп тестов, precache и allowlist 25 файлов.
- [Ревью Neon](https://github.com/maxvfk/vn-guide-library/pull/3#issuecomment-7486104732): READY TO MERGE, A–E PASS (C с оговоркой), четыре дополнительные adversarial-группы, P0/P1/P2 отсутствуют.
- Локальная библиотека, offline PWA, восстановление чтения, поиск, persistent storage, versioned backup/restore и legacy progress import реализованы. P3-1–3 M4a и P3-A M3 отложены до практической эксплуатации; документация уточнена.

## Следующий шаг

M4b: владелец разрешил публикацию и вручную запустил workflow. [Run 47890138169](https://github.com/maxvfk/vn-guide-library/actions/runs/47890138169) завершён success: package и deploy выполнены успешно. GitHub подтвердил deployment SHA `d55f237610ac013482e8fa609bc31284a9149557` 2026-12-07 18:24:29 UTC и URL https://maxvfk.github.io/vn-guide-library/. Прямая внешняя проверка HTTPS/manifest/MIME через web-инструмент недоступна; требуется проверка фактического origin на устройствах. Оба пользователя независимо проверяют приложение на своих телефонах Android по [инструкции](docs/USER-GUIDE.md). Библиотеки и отметки не синхронизируются; одинаковые гайды могут иметь разные отметки на двух телефонах. [Подготовка Pages](docs/PAGES-RELEASE.md).

## Открыто

- Публикация подтверждена журналом GitHub Actions. Фактическая доступность URL и Android acceptance ожидают проверки.
- Проверка физического Android, совместимости реальных гайдов и настоящего legacy export (форма checked, edition, дополнительные поля) на обоих устройствах.
- При немедленном завершении процесса возможна потеря неподтверждённой записи; persistent storage не заменяет backup. Общий origin GitHub Pages разделяет границы хранения и квоты. Backup не зашифрован и ограничен форматом v1.
- Несовместимые обновления HTML по-прежнему отклоняются. HTML-only разделы и синхронизация вне MVP.
- Реальные гайды, отметки и backup не публикуются. M4b нельзя считать завершённым до подтверждения фактической приёмки.
