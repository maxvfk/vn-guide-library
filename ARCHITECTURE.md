# Архитектура — data-only (D-009)

Исторический active HTML probe и его NO-GO: [docs/M1-PROBE.md](docs/M1-PROBE.md). Владелец одобрил пробу альтернативы 2026-12-07.

## Компоненты прототипа
- Shell: каталог, импорт/обновление, выбор гайда, навигация, ошибки. Vanilla HTML/CSS/JS; исходники index.html, styles.css, app.js.
- LocalGuideProvider: list(), get(libraryId), find(identity), add(), mutate(). SourceRef содержит providerId и sourceId; стабильный libraryId назначается локально. Будущие remote providers не реализованы.
- IndexedDB vn-guide-library-v1, один object store guides с unique identity index. В целях простоты прототипа исходные bytes, projected guide, progress, session и metadata — отдельные поля одной записи, а не раздельные stores; одна транзакция и optimistic revision предотвращают частичное обновление и потерю состояния при конкуренции. Успех показывается только после transaction completion.
- Identity = JSON.stringify([game.id, game.edition]), SHA-256 исходных bytes, UUID записи. Точный дубликат пропускается. Обновление с тем же identity требует подтверждения; исчезновение старых progress keys блокирует обновление полностью, даже если ключи не отмечены. Иной identity создаёт отдельную запись; смысловое изменение существующего ID не определяется автоматически.
- Состояние progress keyed by end:id, extra:id, step:routeId:checkpointId (совместимые ключи исходного шаблона). IDs должны быть стабильными, ASCII [A-Za-z0-9_.-], явные уникальные checkpoint IDs в пределах маршрута; отсутствующие/дублированные ID отклоняются.
- Session: section + showSpoilers; lastOpened сортирует каталог. Scroll restore и автоматическое продолжение последнего гайда — M3.
- Ограничение импорта 2 MiB UTF-8, ограниченные массивы, длины полей, число объектов. Неизвестные дополнительные поля не рендерятся, оригинальные bytes сохраняются. Неподдержанные схемы/типы шагов отклоняются.

## Импорт и renderer
Detached template используется исключительно для извлечения ровно одного script#initial-guide[type=application/json]. template.content не присоединяется к live DOM. JSON.parse, проверка типов, уникальности IDs и проекция только известных полей; DOM формируется через createElement/textContent, не из исходной разметки. Никаких iframe/bridge, выполнения импортированного кода, исходных стилей, external resources. Поддерживаемые разделы: game overview, routes/chapters/steps/endings, collections, calendar, cast, sources, glossary; глобальные/локальные спойлеры и checkboxes. Исходные HTML-only графы/исследования, редактор JSON, внутригайдовский поиск и миграция старого progress export не реализованы в прототипе; их необходимость уточнить до MVP. Никаких выдуманных сюжетных данных.

## Модель угроз
- Origin maxvfk.github.io разделяется с другими Pages-приложениями; path не изолирует их. Отказ от исполнения импортированного кода устраняет iframe self-navigation и Storage Bridge из архитектуры, но не делает origin независимым от доверенного кода других PWA.
- CSP index: default-src none; script-src/style-src self; connect-src/img-src/frame-src/object-src/base-uri/form-action none. Нет автоматических сетевых ресурсов из гайда. Source links проходят HTTP(S) URL validation, без credentials; открываются только после явного подтверждения в отдельном окне с noopener/noreferrer. Не заявлять, что содержание внешних сайтов безопасно.
- Проверки hostile fixtures: HTML script/img/iframe/refresh/style, инъекции в текст, неверные URL, невалидные схемы/duplicate IDs, отсутствие наблюдаемых запросов. Полноценная проверка production CSP, IndexedDB и обычного HTTP-origin ещё нужна.
- Локальная очистка/eviction может удалить данные. Запрос persistent storage, versioned backup (original bytes, state, sessions, конфликтная/повреждённая загрузка) — обязательные M3/M4. Не рассчитывать на unload; подтверждённая запись важнее оптимистического UI.

## PWA, позже
Service worker с относительными URL/scope, versioned app-shell cache; не кешировать чужие приложения. После первого кеширования показать offline-ready. Manifest start_url/scope relative. При обновлении SW не удалять IndexedDB. Pages deploy только с разрешения владельца. Полноценный Android тест обязателен.

## Gate
См. [TASKS.md](TASKS.md) и [docs/DATA-ONLY-PROTOTYPE.md](docs/DATA-ONLY-PROTOTYPE.md). Реализация на ветке — проба, не release; M1 real-origin проверка и review предшествуют приёмке M2.
