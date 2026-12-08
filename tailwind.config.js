/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './js/**/*.js'
  ],
  theme: {
    extend: {
      colors: {
        bp: {
          bg: '#0B0F14',
          panel: '#11161D',
          amoled: '#000000',
          emerald: '#10B981'
        }
      }
    }
  },
  plugins: []
};
