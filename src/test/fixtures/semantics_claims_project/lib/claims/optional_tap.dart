import 'package:flutter/material.dart';

/// A box that is a control only when it is given a tap handler.
class TapBox extends StatelessWidget {
  const TapBox({super.key, required this.child, this.onTap, this.semanticsIdentifier});

  final Widget child;
  final VoidCallback? onTap;
  final String? semanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    final box = GestureDetector(
      onTap: onTap,
      child: Container(child: child),
    );
    if (onTap == null) return box;
    return Semantics(
      identifier: semanticsIdentifier,
      button: true,
      child: box,
    );
  }
}

class RoundedBox extends StatelessWidget {
  const RoundedBox({super.key, required this.child, this.onPressed, this.semanticsIdentifier});

  final Widget child;
  final VoidCallback? onPressed;
  final String? semanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    return TapBox(
      onTap: onPressed,
      semanticsIdentifier: semanticsIdentifier,
      child: ClipRRect(child: child),
    );
  }
}

/// Never tappable: both boxes are decoration.
class ClippedBox extends StatelessWidget {
  const ClippedBox({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return TapBox(child: TapBox(child: child));
  }
}

/// Shows its close button only when asked to.
class InfoCard extends StatelessWidget {
  const InfoCard({super.key, required this.child, this.showClose = false, this.onClose});

  final Widget child;
  final bool showClose;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        if (showClose) IconButton(onPressed: onClose, icon: const Icon(Icons.close)),
        child,
      ],
    );
  }
}

/// A text field stays a control without the optional tap handler around it.
/// Tappable only where the flag is on. The flag is required, but a call may still pass false.
class FlagBox extends StatelessWidget {
  const FlagBox({super.key, required this.child, required this.tappable});

  final Widget child;
  final bool tappable;

  @override
  Widget build(BuildContext context) {
    return Column(children: [if (tappable) InkWell(onTap: () {}, child: child)]);
  }
}

class TapField extends StatelessWidget {
  const TapField({super.key, required this.semanticsIdentifier, this.onTap});

  final String semanticsIdentifier;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Semantics(
        identifier: semanticsIdentifier,
        child: const TextField(),
      ),
    );
  }
}
