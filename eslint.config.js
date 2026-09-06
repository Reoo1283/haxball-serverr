const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
    {
        ignores: [
            'node_modules/**',
            'logs/**',
            'maps/**',
            'database.sqlite',
            '*.sqlite'
        ]
    },

    js.configs.recommended,

    {
        files: ['**/*.js', '!public/**'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: {
                ...globals.node,
                console: 'readonly'
            }
        },
        rules: {

            'eqeqeq': ['error', 'smart'],                 
            'prefer-const': 'error',                      
            'prefer-arrow-callback': 'error',
            'no-useless-return': 'error',
            'no-lonely-if': 'error',
            'object-shorthand': ['error', 'always'],
            'no-empty': ['error', { allowEmptyCatch: true }], 

            'no-unused-vars': ['error', {
                args: 'none',                
                caughtErrors: 'none',        
                ignoreRestSiblings: true     
            }],

            'no-restricted-globals': ['error', 'event'], 
        }
    },

    {
        files: ['public/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {
                ...globals.browser,
                console: 'readonly'
            }
        },
        rules: {
            'eqeqeq': ['error', 'smart'],
            'prefer-const': 'error',
            'prefer-arrow-callback': 'error',
            'no-useless-return': 'error',
            'no-lonely-if': 'error',
            'object-shorthand': ['error', 'always'],
            'no-empty': ['error', { allowEmptyCatch: true }],

            'no-unused-vars': ['error', {
                args: 'none',
                caughtErrors: 'none',
                ignoreRestSiblings: true
            }]
        }
    }
];