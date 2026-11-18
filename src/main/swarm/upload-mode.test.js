const isPackaged = { value: false };
jest.mock('electron', () => ({
  app: {
    get isPackaged() {
      return isPackaged.value;
    },
  },
}));

const { deferredUploads } = require('./upload-mode');

describe('deferredUploads', () => {
  const saved = process.env.FREEDOM_SWARM_DEFERRED_UPLOADS;
  afterEach(() => {
    if (saved === undefined) delete process.env.FREEDOM_SWARM_DEFERRED_UPLOADS;
    else process.env.FREEDOM_SWARM_DEFERRED_UPLOADS = saved;
    isPackaged.value = false;
  });

  test('off by default: production uploads are direct', () => {
    delete process.env.FREEDOM_SWARM_DEFERRED_UPLOADS;
    expect(deferredUploads()).toBe(false);
    process.env.FREEDOM_SWARM_DEFERRED_UPLOADS = 'yes';
    expect(deferredUploads()).toBe(false);
  });

  test('on in the source tree when the fixtures ask for it', () => {
    process.env.FREEDOM_SWARM_DEFERRED_UPLOADS = '1';
    expect(deferredUploads()).toBe(true);
  });

  test('a packaged build ignores the switch', () => {
    process.env.FREEDOM_SWARM_DEFERRED_UPLOADS = '1';
    isPackaged.value = true;
    expect(deferredUploads()).toBe(false);
  });
});
