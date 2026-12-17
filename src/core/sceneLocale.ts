import { currentLang } from "../i18n";

const en = {
  title: "Scene references", desc: "Collect local files and mark short clips in a scene note.",
  referenced: "In this note", folder: "Browse this folder", folderHint: "Look for media next to this note. Subfolders are not scanned.",
  none: "No local media links in this note.", emptyFolder: "No media in this folder.", browse: "Show folder files", file: "Media file",
  search: "Filter by file name", noMatches: "No matching files.", add: "Select", clear: "Clear selection", summary: "Copy reference list", heading: "Scene references", copied: "Reference list copied.",
  failedCopy: "Select and copy the list manually.", selected: "Selected files", unchecked: "No files selected.",
  uses: "Find uses in this folder", scan: "Find uses", scanning: "Reading notes in this folder…", stop: "Stop", stopped: "Search stopped.",
  notFound: "No matching uses in the notes checked.", usesDescription: "Checks up to 200 notes in this folder, including Media Engine blocks. No notes are changed.",
  partial: "Only the first 200 notes in this folder were checked.", readError: "Some notes could not be read.", cannotRead: "Could not read this note.",
  clip: "Mark a video clip", name: "Clip name", start: "Start", end: "End", rangeHint: "Use seconds or a time like 01:24.",
  insert: "Append clip to note", invalid: "Enter a name and an end time later than the start.",
  moved: "The note or file has changed. Open Scene references again.", added: "Clip added at the end of the note.",
};

const ru: Record<keyof typeof en, string> = {
  title: "Референсы сцены", desc: "Собирает файлы из хранилища и отмечает отрывки видео в заметке.",
  referenced: "В этой заметке", folder: "Файлы из этой папки", folderHint: "Поиск только рядом с заметкой, без вложенных папок.",
  none: "В заметке нет ссылок на локальные медиафайлы.", emptyFolder: "В этой папке нет медиафайлов.", browse: "Показать файлы папки", file: "Медиафайл",
  search: "Фильтр по имени файла", noMatches: "Подходящих файлов нет.", add: "Выбрать", clear: "Снять выбор", summary: "Копировать список", heading: "Референсы сцены", copied: "Список скопирован.",
  failedCopy: "Выделите и скопируйте список.", selected: "Выбранные файлы", unchecked: "Файлы не выбраны.",
  uses: "Где используется файл", scan: "Найти в этой папке", scanning: "Читаю заметки в этой папке…", stop: "Остановить", stopped: "Поиск остановлен.",
  notFound: "В проверенных заметках ссылок на файл нет.", usesDescription: "Проверяет до 200 заметок в этой папке, в том числе блоки Media Engine. Ничего не меняет.",
  partial: "Проверены только первые 200 заметок папки.", readError: "Некоторые заметки не удалось прочитать.", cannotRead: "Не удалось прочитать эту заметку.",
  clip: "Отметить отрывок видео", name: "Название отрывка", start: "Начало", end: "Конец", rangeHint: "В секундах или в формате 01:24.",
  insert: "Добавить отрывок в конец заметки", invalid: "Введи название и время конца позже начала.",
  moved: "Заметка или файл изменились. Открой «Референсы сцены» заново.", added: "Отрывок добавлен в конец заметки.",
};

export const sceneText = (key: keyof typeof en): string => (currentLang() === "ru" ? ru : en)[key];
