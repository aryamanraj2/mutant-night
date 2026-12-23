'use strict';

const path = require('path');
const assert = require('assert');
const { readdir } = require('fs/promises');
const scan = require('../lib/scan');

describe('picomatch', () => {
  describe('.scan', async () => {
    it('should detect a closed brace that has no comma or range', () => {
      assert.strictEqual(scan('{a}').isBrace, true);
    });

    const files = await readdir(path.join(__dirname, '..', 'lib'));

    it('should not treat real file names as globs', () => {
      assert.deepStrictEqual(files.filter(file => scan(file).isGlob), []);
    });
  });
});
