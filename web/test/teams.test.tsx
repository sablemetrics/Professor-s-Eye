import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { pageFor } from '../src/App';
import { TeamsPage } from '../src/pages/TeamsPage';
import { TeamDetails } from '../src/components/MyTeam';
import { TeamRegistered } from '../src/components/MatchScreen';

describe('Teams', () => {
  it('has its own tab', () => {
    expect(pageFor('/tools/teams').type).toBe(TeamsPage);
  });

  it('shows a whole team, marking what the game has not shown yet', () => {
    const html = renderToStaticMarkup(
      <TeamDetails team={{ id: 1, name: 'M-D', paste: 'Veterok (Whimsicott) @ Focus Sash\nAbility: Prankster\n- Tailwind\n- Encore', species: ['Whimsicott'], savedAt: '' }} />,
    );
    expect(html).toContain('Whimsicott');
    expect(html).toContain('Veterok');
    expect(html).toContain('Focus Sash');
    expect(html).toContain('Encore');
    expect(html.match(/not read/g)).toHaveLength(2); // nature, stat points
  });

  it('says when a team was registered', () => {
    const html = renderToStaticMarkup(<TeamRegistered name="M-D" onClose={() => {}} />);
    expect(html).toContain('Team Registered');
    expect(html).toContain('M-D');
    expect(renderToStaticMarkup(<TeamRegistered name="M-D" updated onClose={() => {}} />)).toContain('Team Updated');
  });
});
