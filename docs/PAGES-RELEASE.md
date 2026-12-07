# Подготовка GitHub Pages

`scripts/package_pages.py` помещает в новый каталог только пути `SHELL_FILES`, `sw.js` и пустой `.nojekyll`. Проверка SHA-256 precache обязательна. Исходные записи библиотеки, тесты, документы и рабочие каталоги отсутствуют в артефакте.

```sh
python scripts/update_shell.py --check
python scripts/package_pages.py /tmp/vn-guide-pages-preview
```

После отдельного разрешения владельца в M4b источник GitHub Pages выбирается как GitHub Actions. Workflow **Prepare GitHub Pages release** запускается вручную. Запуск без параметра `publish` делает только артефакт. Публикация требует `publish: true`, ветку `main` и окружение `github-pages`. Сборка читает репозиторий с `contents: read`, deploy job использует `pages: write` и `id-token: write`.

После публикации проверить HTTPS, MIME type модулей и manifest, scope Service Worker и installability под фактическим subpath. Затем пройти сценарий владельца на Android. [Целевой URL](https://maxvfk.github.io/vn-guide-library/) · [Приёмка M4b](USER-GUIDE.md#m4b--проверка-владельцем-на-физическом-android)
