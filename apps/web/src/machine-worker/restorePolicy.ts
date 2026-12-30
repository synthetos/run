/** Reviewed source-to-target exceptions. All other writable differences
 * stay in the restore plan, including switch, motor and homing settings. */
export const restorePolicy = {
  'tinyg-en': {
    'tinyg-440': {
      builds: [440.20, 440.21],
      outOfRange: [
        'xjd', 'xjm', 'xvm', 'xfr',
        'yjd', 'yjm', 'yvm', 'yfr',
        'zjd', 'zjm', 'zvm', 'zfr',
        'ajd', 'ajm', 'avm', 'afr', 'ara',
        'bjd', 'bjm', 'bvm', 'bfr', 'bra',
        'cjd', 'cjm', 'cvm', 'cfr', 'cra',
      ],
    },
  },
};
