<?php
  require_once 'config/config.php';
  $appName = $appPublicName ?? 'BATTLEZONE';
  $appDescription = 'Play '.$appName.' online for free in your browser. Faithful remake of the 1980 Atari vector arcade tank game with no download required.';
  $appPrefix = 'bz';
  $appNoscript =
    '<h1>'.$appName.'</h1>'.
    '<p>Battlezone is the 1980 arcade game by Atari, the first-person tank battle drawn on a vector monitor: '.
    'a wireframe world of tanks, missiles and a volcano on the horizon, seen through a periscope.</p>'.
    '<p>This is a faithful remake that runs directly in your web browser. '.
    'There is nothing to install and nothing to download — just open the page and play. '.
    'Please enable JavaScript to start the game.</p>'.
    '<p><a href="about">More about Battlezone and this remake</a></p>';
  $appOpenGraph = [
    'image' => 'images/app-icon-512x512.png',
  ];
  $appJsonLd = [
    'genre' => 'Shoot \'em up',
    'isBasedOn' => [
      '@type' => 'VideoGame',
      'name' => 'Battlezone',
      'author' => ['@type' => 'Person', 'name' => 'Ed Rotberg'],
      'publisher' => [
        ['@type' => 'Organization', 'name' => 'Atari'],
      ],
      'datePublished' => '1980',
      'gamePlatform' => 'Arcade',
    ],
  ];
  require_once 'app/svision/php/main.php';
