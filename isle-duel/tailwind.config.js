export default {
  content: ['./index.html', './src/client/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#17303A', soft: '#4A626B', paper: '#FBF7EC', line: '#D9CFB4', sand: '#EFE6CE',
        sea: '#1F6472', deep: '#174B57', seat0: '#1D4ED8', seat1: '#D97706', alarm: '#B42318',
      },
      fontFamily: { display: ['"Iowan Old Style"', '"Palatino Linotype"', 'Palatino', 'Georgia', 'serif'] },
    },
  },
};
