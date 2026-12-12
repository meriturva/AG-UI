import { Component, ElementRef, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpAgent } from '@ag-ui/client';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [FormsModule],
  template: `
    <main style="display: grid; grid-template-columns: 1fr 1fr; gap: 2rem; max-width: 1000px; margin: 2rem auto; font-family: system-ui;">

      <!-- Contenuto della pagina web che l'agente leggerà -->
      <article #pageContent style="border: 1px solid #ddd; padding: 1.5rem; border-radius: 8px;">
        <h2>Offerta Laptop Pro 16</h2>
        <p><strong>Prezzo:</strong> {{ price() }} €</p>
        <p><strong>Disponibilità:</strong> {{ inStock() ? 'Disponibile' : 'Esaurito' }}</p>
        <p>
          Schermo OLED 4K, 32GB di RAM, SSD da 1TB.
          Garanzia estesa 3 anni inclusa solo per ordini effettuati entro venerdì.
        </p>

        <hr />
        <button (click)="price.set(price() - 100)">Applica sconto -100€</button>
        <button (click)="inStock.set(!inStock())" style="margin-left: 0.5rem;">
          Cambia disponibilità
        </button>
      </article>

      <!-- Chat AG-UI -->
      <section>
        <h3>Assistente AG-UI</h3>
        <div style="border: 1px solid #ccc; padding: 1rem; min-height: 260px; margin-bottom: 1rem;">
          @for (msg of messages(); track msg.id) {
            <p><strong>{{ msg.role === 'user' ? 'Tu' : 'AI' }}:</strong> {{ msg.content }}</p>
          }
        </div>

        @if (errorMessage()) {
          <p role="alert" style="color: #b00020;">{{ errorMessage() }}</p>
        }

        <form (ngSubmit)="send()" style="display: flex; gap: 0.5rem;">
          <input
            [(ngModel)]="prompt"
            name="prompt"
            placeholder="Es: Quanto costa ora? / Spiega la parte selezionata"
            [disabled]="isRunning()"
            style="flex: 1; padding: 0.5rem;"
          />
          <button type="submit" [disabled]="isRunning() || !prompt.trim()">Invia</button>
        </form>
      </section>

    </main>
  `,
})
export class App {
  private readonly pageContent = viewChild.required<ElementRef<HTMLElement>>('pageContent');

  private readonly agent = new HttpAgent({
    url: 'http://localhost:5000/agent',
    threadId: crypto.randomUUID(),
  });

  protected readonly price = signal(1899);
  protected readonly inStock = signal(true);

  protected prompt = '';
  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly isRunning = signal(false);
  protected readonly errorMessage = signal('');

  protected async send(): Promise<void> {
    const text = this.prompt.trim();
    if (!text || this.isRunning()) return;

    this.prompt = '';
    this.errorMessage.set('');
    this.isRunning.set(true);

    try {
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: text,
      };

      this.messages.update((list) => [...list, userMsg]);

      // Il server AG-UI non accetta messaggi con ruolo "reasoning" nella cronologia
      this.agent.setMessages(this.agent.messages.filter((m) => m.role !== 'reasoning'));
      this.agent.addMessage(userMsg);

      const visibleText = this.pageContent().nativeElement.innerText;
      const selectedText = window.getSelection()?.toString().trim() || 'Nessuna selezione';

      await this.agent.runAgent(
        {
          runId: crypto.randomUUID(),
          context: [
            { description: 'URL e titolo della pagina', value: `${document.title} (${window.location.href})` },
            { description: 'Contenuto visibile della pagina', value: visibleText },
            { description: 'Testo attualmente selezionato dall\'utente', value: selectedText },
          ],
        },
        {
          onTextMessageStartEvent: ({ event }) => {
            this.messages.update((list) => [
              ...list,
              { id: event.messageId, role: 'assistant', content: '' },
            ]);
          },
          onTextMessageContentEvent: ({ event }) => {
            this.messages.update((list) =>
              list.map((m) =>
                m.id === event.messageId ? { ...m, content: m.content + event.delta } : m
              )
            );
          },
          onRunErrorEvent: ({ event }) => {
            console.error('AG-UI Error:', event.message);
            this.errorMessage.set('Il servizio non ha potuto rispondere. Controlla i log del backend.');
          },
        }
      );
    } catch (error) {
      console.error('Errore durante la richiesta AG-UI:', error);
      if (!this.errorMessage()) {
        this.errorMessage.set('Impossibile completare la richiesta. Verifica che il backend sia avviato e controlla i log.');
      }
    } finally {
      this.isRunning.set(false);
    }
  }
}
