# Media Engine

[English](README.md)

Media Engine — плагин для Obsidian 1.8.7+ на desktop и mobile, интерфейс на русском и английском, автор — whoisyona. Он собирает медиа в заметках: баннеры, мудборды, карусели, клипы и сцены.

В демо Last train мы снимаем сцену у Canary Wharf. Banner делает кадр входа обложкой заметки, а Moodboard собирает материалы: изображения, цветовые плашки и заметки.

![Last train: обложка и мудборд](docs/media/last-train-note.webp)

Откройте выбор изображений для мудборда и отметьте две фотографии станции как референсы света.

![Выбор референсов](docs/media/picker-standard.webp)

Carousel показывает изображения и видео слайдами, с миниатюрами; открываем одиночную карусель и сравниваем два ракурса рядом:

![Одиночная карусель](docs/media/default-carousel-1.2.3.webp)

![Сравнение ракурсов](docs/media/compare-angles.webp)

В клипе выделяем фары поезда с 0:05 до 0:09: Video clip хранит временной диапазон и не меняет оригинал, а Scene references сохраняет клип и кадры-референсы.

![Диапазон клипа](docs/media/headlight-clip.webp)

Следующий снимок platform-glass.jpg фильтр изображений перенесёт из Inbox в Attachments/Last train, ссылка в заметке останется рабочей; перед переносом пачки старых снимков можно увидеть список.

![До автосортировки](docs/media/attachment-before.webp)

![После автосортировки](docs/media/attachment-after.webp)

Дополнительно: [лента в действии](docs/media/clip-in-action.webp). Полный [пример Last train](docs/media/last-train.md), [атрибуция](docs/media/credits.md) и описание [блоков](docs/blocks.md).

Медиа в локальном хранилище работают офлайн. Онлайн-медиа ждёт клика; поведение меняется в настройках.

## Установка

Скачайте main.js, styles.css и manifest.json из [последнего релиза](https://github.com/whoisyonaa/media-engine/releases/latest) и положите в `<vault>/.obsidian/plugins/media-engine/`. Сохраните data.json, включите Community plugins.

Из исходников: `npm ci --ignore-scripts` и `npm run check`.

Лицензия: [LICENSE](LICENSE).
