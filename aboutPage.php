<?php

require_once 'app/svision/php/abstractAboutPage.php';

/**
 * The /about page: the story of the original Battlezone and this remake.
 * Skeleton text (BZ-M2); the credits and the links are BZ-M9.
 */
class AboutPage extends AbstractAboutPage {

  protected function aboutData() {
    return [
      'image' => 'images/cover.png',
      'sections' => [
        [
          'heading' => 'The original game (1980)',
          'html' =>
            '<p>Battlezone was released by Atari in 1980, designed by Ed Rotberg. It was one of the first '.
            'games to show a first-person three-dimensional world: a wireframe battlefield on a vector '.
            'monitor, seen through a periscope, with enemy tanks, supertanks, missiles and a flying saucer, '.
            'a volcano erupting on the horizon and a radar on top of the screen. The two-handle tank '.
            'controls and the red and green cellophane over the monitor are part of its look.</p>',
        ],
        [
          'heading' => 'This remake',
          'html' =>
            '<p>This remake draws the same vector shapes as the original, with the same geometry, in your '.
            'web browser. There is nothing to install and nothing to download — just open the page and '.
            'play, free of charge. The game supports keyboard, touch controls and gamepads.</p>'.$this->installNote(),
        ],
        [
          'heading' => 'Printable models',
          'html' => $this->modelsHtml(),
        ],
        [
          'heading' => 'Other games',
          'html' =>
            '<p>This remake is one of a growing collection of classic games from the 8-bit and 16-bit era '.
            '— ZX Spectrum, Commodore 64, arcade and more — rebuilt faithfully on the same library and '.
            'playable in your browser, free of charge. Browse the whole collection at '.
            '<a href="https://retrogames.free/" target="_blank" rel="noopener">retrogames.free</a>.</p>',
        ],
      ],
      'footer' =>
        '<p>An unofficial fan remake. The original game and its artwork belong to their authors (Atari). '.
        'The remake\'s source code is licensed under <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>.</p>',
    ];
  } // aboutData

  /**
   * The STL models of tools/shapes2stl.mjs in stl/: a viewer (app/stlViewer.js, standalone in the build)
   * and a download link each.
   */
  const MODELS = [
    'tank'      => 'Tank',
    'supertank' => 'Supertank',
    'missile'   => 'Missile',
    'saucer'    => 'Saucer',
  ];

  protected function modelsHtml() {
    $html =
      '<p>The enemies as they are stored in the ROM, turned into STL files for 3D printing: every vertex '.
      'and every line of the vector shape as a thin wire (0.4 mm), the slow tank about 57 mm long. Drag to '.
      'turn a model; the link downloads the file.</p>'.
      '<style>'.
      ' .models { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }'.
      ' figure.stl { margin: 0; border: 2px solid #aaa; padding: 8px; background: #000; }'.
      ' figure.stl svg { display: block; width: 100%; height: auto; cursor: grab; touch-action: none; }'.
      ' figure.stl figcaption { text-align: center; font-size: 14px; color: #ccc; margin-top: 6px; }'.
      '</style>'.
      '<div class="models">';
    foreach (self::MODELS as $file => $label) {
      $html .= '<figure class="stl" data-src="stl/'.$file.'.stl"><figcaption>'.$label.'</figcaption></figure>';
    }
    $html .= '</div><script src="'.$this->importPath().'/stlViewer.js"></script>';
    return $html;
  } // modelsHtml

} // AboutPage
