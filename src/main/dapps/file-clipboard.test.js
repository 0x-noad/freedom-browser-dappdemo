const mockWrite = jest.fn(async () => {});
const mockWriteText = jest.fn(async () => {});
class MockClipboardItem {
  constructor(entries) {
    this.entries = entries;
    this.types = Object.keys(entries);
  }
}
const mockElectron = {
  clipboard: { write: mockWrite, writeText: mockWriteText },
  ClipboardItem: MockClipboardItem,
};
jest.mock('electron', () => mockElectron);
jest.mock('electron-log', () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn() }));

const { writeFileToClipboard, clipboardFormats } = require('./file-clipboard');

const raw = (format) => `electron application/osclipboard;format="${format}"`;
const textOf = async (blob) => Buffer.from(await blob.arrayBuffer());

beforeEach(() => {
  jest.clearAllMocks();
  mockElectron.clipboard.write = mockWrite;
  mockElectron.ClipboardItem = MockClipboardItem;
});

describe('a file on the clipboard, as a file', () => {
  const FILE = '/tmp/dapp files/f-1/my note é.txt';
  const URL_ = 'file:///tmp/dapp%20files/f-1/my%20note%20%C3%A9.txt';

  test('macOS: the file URL as public.file-url', () => {
    expect(clipboardFormats(FILE, 'darwin')).toEqual({ [raw('public.file-url')]: URL_ });
  });

  test('Linux: text/uri-list and GNOME’s copied-files list', () => {
    expect(clipboardFormats(FILE, 'linux')).toEqual({
      'text/uri-list': `${URL_}\r\n`,
      [raw('x-special/gnome-copied-files')]: `copy\n${URL_}`,
    });
  });

  test('Windows: the path as FileNameW, UTF-16 with its terminator', () => {
    const win = 'C:\\Users\\u\\AppData\\tmp\\f-1\\nöte.txt';
    const formats = clipboardFormats(win, 'win32');
    expect(Object.keys(formats)).toEqual([raw('FileNameW')]);
    const bytes = formats[raw('FileNameW')];
    expect(bytes.toString('utf16le')).toBe(`${win}\0`);
    expect(bytes.length).toBe((win.length + 1) * 2);
  });

  test('a platform with no way has no formats', () => {
    expect(clipboardFormats(FILE, 'freebsd')).toBeNull();
    expect(clipboardFormats(FILE, 'aix')).toBeNull();
  });

  test('everything of one copy is committed in one write, as one item', async () => {
    expect(await writeFileToClipboard(FILE, { platform: 'linux' })).toBe(true);
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const [items] = mockWrite.mock.calls[0];
    expect(items).toHaveLength(1);
    expect(items[0]).toBeInstanceOf(MockClipboardItem);
    expect(items[0].types).toEqual(['text/uri-list', raw('x-special/gnome-copied-files')]);
    expect((await textOf(items[0].entries['text/uri-list'])).toString()).toBe(`${URL_}\r\n`);
  });

  test('the macOS write carries the URL and nothing else', async () => {
    expect(await writeFileToClipboard(FILE, { platform: 'darwin' })).toBe(true);
    const [[item]] = mockWrite.mock.calls[0];
    expect(item.types).toEqual([raw('public.file-url')]);
    expect((await textOf(item.entries[raw('public.file-url')])).toString()).toBe(URL_);
  });

  test('a failed write, a platform with no way and a clipboard without the API answer false; text is never written instead', async () => {
    mockWrite.mockRejectedValueOnce(new Error('pasteboard busy'));
    expect(await writeFileToClipboard(FILE, { platform: 'darwin' })).toBe(false);
    expect(await writeFileToClipboard(FILE, { platform: 'freebsd' })).toBe(false);
    mockElectron.clipboard.write = undefined;
    expect(await writeFileToClipboard(FILE, { platform: 'darwin' })).toBe(false);
    mockElectron.clipboard.write = mockWrite;
    mockElectron.ClipboardItem = undefined;
    expect(await writeFileToClipboard(FILE, { platform: 'darwin' })).toBe(false);
    expect(mockWriteText).not.toHaveBeenCalled();
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });
});
