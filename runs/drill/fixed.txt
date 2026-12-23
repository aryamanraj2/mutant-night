'use strict';

const assert = require('assert');
const scan = require('../lib/scan');

describe('picomatch', () => {
  describe('.scan', () => {
    it('should detect a closed brace that has no comma or range', () => {
      assert.strictEqual(scan('{a}').isBrace, true);
    });
  });
});
