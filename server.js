import express from 'express';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import 'dotenv/config';

const app = express();
const gemini = new GoogleGenAI();
const openai = new OpenAI();

app.use(express.json());
app.use(express.static('public'));

app.post('/api/generate', async (req, res) => {
  const { prompt, provider = 'gemini' } = req.body;
  if (!prompt) return res.status(400).json({ error: 'Prompt is required' });

  try {
    let base64Image;

    if (provider === 'gemini') {
      const response = await gemini.models.generateImages({
        model: 'imagen-3.0-generate-002',
        prompt,
        config: { numberOfImages: 1, outputMimeType: 'image/jpeg' },
      });
      base64Image = response.generatedImages[0].image.imageBytes;
    } 
    else if (provider === 'openai') {
      const response = await openai.images.generate({
        model: 'gpt-image-1',
        prompt,
        size: '1024x1024',
      });
      base64Image = response.data[0].b64_json;
    } 
      / Add this branch inside your /api/generate route in server.js
else if (provider === 'pollinations') {
  const encodedPrompt = encodeURIComponent(prompt);
  const imageUrl = `https://pollinations.ai{encodedPrompt}?nologo=true`;
  const imgRes = await fetch(imageUrl);
  const arrayBuffer = await imgRes.arrayBuffer();
  base64Image = Buffer.from(arrayBuffer).toString('base64');
}
    else if (provider === 'stability') {
      const formData = new FormData();
      formData.append('prompt', prompt);
      formData.append('output_format', 'jpeg');

      const stRes = await fetch('https://stability.ai', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.STABILITY_API_KEY}`,
          Accept: 'application/json',
        },
        body: formData,
      });
      const stData = await stRes.json();
      if (!stRes.ok) throw new Error(stData.errors?.[0] || 'Stability API error');
      base64Image = stData.image;
    } 
    else {
      return res.status(400).json({ error: 'Unsupported provider' });
    }

    res.json({ image: `data:image/jpeg;base64,${base64Image}` });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Image generation failed' });
  }
});

app.listen(3000, () => console.log('Running on http://localhost:3000'));
