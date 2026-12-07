require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');

async function testGemini() {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: 'Hello, world!',
    });
    console.log('SUCCESS:');
    console.log(response.text);
  } catch (error) {
    console.error('ERROR:');
    console.error(error);
  }
}

testGemini();
