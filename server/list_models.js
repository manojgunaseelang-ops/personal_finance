require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');

async function listModels() {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const models = await ai.models.list();
    console.log('Available Models:');
    for await (const m of models) {
      console.log(m.name);
    }
  } catch (error) {
    console.error('ERROR:');
    console.error(error);
  }
}

listModels();
